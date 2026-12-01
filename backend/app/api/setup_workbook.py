"""The full setup workbook: masters, people, team, calendar, project, milestones, tasks and dependencies from one Excel file."""
import json
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.deps import get_db, require
from app.models import User
from app.modules.excel_intel.reader import UnsafeFileError
from app.modules.setup_workbook import service as svc

router = APIRouter()
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


async def _read(file: UploadFile) -> tuple[str, bytes]:
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if not data or len(data) > limit:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "File is empty or too large")
    return (file.filename or "upload.xlsx").replace("\\", "/").split("/")[-1][:300], data


def _cfg(raw: Optional[str]) -> dict:
    try:
        return json.loads(raw) if raw else {}
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "config is not valid JSON") from e


ALL = ("projects:create", "master:write", "imports:commit")  # it creates masters, a project and a plan, so all three rights are needed


@router.get("/template")
def template(_: User = Depends(require(*ALL))):
    return Response(svc.tracker_template_xlsx(), media_type=XLSX, headers={"Content-Disposition": 'attachment; filename="WFX_Import_Template.xlsx"'})


@router.post("/preview")
async def preview(file: UploadFile = File(...), config: Optional[str] = Form(None), db: Session = Depends(get_db), user: User = Depends(require(*ALL))):
    name, data = await _read(file)
    try:
        return svc.analyze(db, user, name, data, _cfg(config))
    except UnsafeFileError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e


@router.post("/commit")
async def commit(file: UploadFile = File(...), config: Optional[str] = Form(None), db: Session = Depends(get_db), user: User = Depends(require(*ALL))):
    name, data = await _read(file)
    try:
        return svc.commit(db, user, name, data, _cfg(config))
    except UnsafeFileError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    except svc.SetupError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e


@router.post("/from-tracker")
async def from_tracker(file: UploadFile = File(...), _: User = Depends(require(*ALL))):
    """A tracker-style workbook (a master sheet with products over Planned/Actual pairs, plus other tabs) comes back as a Setup workbook to review and upload."""
    import json
    from urllib.parse import quote

    from app.modules.setup_workbook import tracker

    name, data = await _read(file)
    try:
        out, rep = tracker.convert_bytes(data)
    except tracker.TrackerError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    except UnsafeFileError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    stem = name.rsplit(".", 1)[0]
    return Response(out, media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{quote(stem)}_setup.xlsx"', "X-Summary": quote(json.dumps(rep)), "Access-Control-Expose-Headers": "X-Summary, Content-Disposition"})
