from app.models.auth import (  # noqa: F401
    AccessRule, AppSetting, AuthSession, LoginHistory, MfaBackupCode, PasswordResetToken, Permission, RefreshToken, Role, RolePermission, User, UserCustomerAccess, UserProjectAccess,
)
from app.models.master import (  # noqa: F401
    Country,
    Customer,
    Department,
    Location,
    Product,
    ProductColor,
    ProductSize,
    ProductVariant,
    Project,
    ProjectDepartment,
    ProjectLocation,
    ProjectProduct,
    ProjectWorkspace,
    ProjectSite,
    StatusConfig,
)
from app.models.calendar import Calendar, CalendarHoliday, CalendarWeeklyOff  # noqa: F401
from app.models.master_import import MasterImportBatch  # noqa: F401
from app.models.governance import (  # noqa: F401
    CustomerLocation, CustomerProduct, EscalationLevel, HierarchyLevel, HierarchyTeam, HierarchyTeamLevel, HierarchyTeamMember, MilestoneTemplate, WorkItemLocation, WorkItemPerson, UserPref, RegisterItem, CalendarFeed, TaskApproval, AutomationRule, RuleFollowup, TimeEntry, TaskDetailSheet, TaskDetailRow, ViewDef, MilestoneTemplateItem, ProjectEscalation, ProjectStageHistory, RaciAssignment, WorkItemAssignee,
)
from app.models.platform import AuditLog, CustomFieldDefinition, CustomFieldValue  # noqa: F401
from app.models.imports import (  # noqa: F401
    ColumnMapping,
    DetectedColumn,
    ImportBatch,
    ImportRowReference,
    MappingTemplate,
    UploadedSheet,
    ValidationIssue,
)
from app.models.canonical import (  # noqa: F401
    ApprovalGate,
    BrdRequirement,
    DateRevision,
    DeliveryItem,
    DiscussionItem,
    HelpdeskItem,
    RequirementLink,
    ScopeDecision,
    DependencyItem,
    GapSpecification,
    ProjectPhase,
    TrackerEvent,
    WorkItem,
    WorkItemDependency,
)
from app.models.workspace import (  # noqa: F401,E402
    ActionItem, AdhocFile, AdhocTask, Attachment, ProjectVersion, ChatMessage, ChatRead, Comment, CoverageActivity, DashboardLayout, DashboardPref, IntegrationItem, ReportItem, UatCycle, UatDefect, UatRun, UatScenario, WeekPlanItem,
)
from app.models.notifications import Notification, OutboundEmail, OutboundWhatsApp, TaskEscalation  # noqa: F401
import app.db.lifecycle_filter  # noqa: F401,E402  (registers the archive/trash filter)
from app.models.reporting import TaskClosure, WeeklyLog  # noqa: F401,E402
from app.models.org import OrgDepartment, OrgTeam, OrgNode, OrgLink, OrgSection, OrgCanvas, OrgVersion, CustomerOrgCanvas  # noqa: F401,E402
from app.models.support import CustomerDepartment, SupportAssignment, SupportFile, SupportRole, SupportTask  # noqa: F401,E402
