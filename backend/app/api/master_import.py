import json
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.models import MasterImportBatch, User
from app.modules.excel_intel.reader import UnsafeFileError
from app.modules.master_import import service as svc

router = APIRouter()


def _cfg(raw: Optional[str]) -> dict:
    if not raw:
        return {}
    try:
        v = json.loads(raw)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "config must be JSON") from e
    if not isinstance(v, dict):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "config must be an object")
    return v


async def _read(file: UploadFile) -> tuple[str, bytes]:
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"File exceeds {get_settings().max_upload_mb} MB")
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "File is empty")
    return (file.filename or "upload").replace("\\", "/").split("/")[-1][:300], data


@router.get("/template")
def template(_: User = Depends(require("master:write"))):
    return Response(svc.template_xlsx(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="WFX_PMO_Master_Data_Template.xlsx"'})


@router.get("/export")
def export_masters(entities: Optional[str] = None, db: Session = Depends(get_db), user: User = Depends(require("master:read"))):
    """All masters (or the comma-separated entities given) as one workbook in the import layout."""
    want = [e.strip() for e in entities.split(",") if e.strip()] if entities else None
    if want and any(e not in svc.EXPORT_SHEETS for e in want):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown master. Use: {', '.join(svc.EXPORT_SHEETS)}")
    write_audit(db, user, "export", "master_data", None, after={"entities": want or "all"})
    db.commit()
    name = "WFX_PMO_Masters.xlsx" if not want or len(want) > 1 else f"WFX_PMO_{want[0]}.xlsx"
    return Response(svc.export_xlsx(db, want), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/preview")
async def preview(file: UploadFile = File(...), config: Optional[str] = Form(None), db: Session = Depends(get_db), _: User = Depends(require("master:write"))):
    name, data = await _read(file)
    try:
        return svc.public(svc.analyze(db, name, data, _cfg(config)))
    except UnsafeFileError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e


@router.post("/commit")
async def commit(file: UploadFile = File(...), config: Optional[str] = Form(None), db: Session = Depends(get_db), user: User = Depends(require("master:write"))):
    name, data = await _read(file)
    try:
        return svc.commit(db, user, name, data, _cfg(config))
    except UnsafeFileError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    except ValueError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e


@router.get("/batches")
def batches(db: Session = Depends(get_db), _: User = Depends(require("master:write"))):
    rows = db.scalars(select(MasterImportBatch).order_by(MasterImportBatch.created_at.desc()).limit(30)).all()
    return {"items": [{"id": str(b.id), "filename": b.filename, "mode": b.mode, "status": b.status, "created_at": b.created_at, "summary": b.summary} for b in rows]}


@router.post("/batches/{batch_id}/rollback")
def rollback(batch_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("master:write"))):
    b = db.get(MasterImportBatch, batch_id)
    if b is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Import not found")
    try:
        return svc.rollback(db, user, b)
    except ValueError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
