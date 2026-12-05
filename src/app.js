import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import healthRoutes from './routes/health.routes.js';
import deedsRoutes from './routes/deeds.routes.js';
import vacantLandsRoutes from './routes/vacant-lands.routes.js';
import digitalTwinRoutes from './routes/digital-twin.routes.js';
import attachmentsRoutes from './routes/attachments.routes.js';
import uploadsRoutes from './routes/uploads.routes.js';
import recordsRoutes from './routes/records.routes.js';
import archiveRoutes from './routes/archive.routes.js';
import authRoutes from './routes/auth.routes.js';
import usersRoutes from './routes/users.routes.js';
import organizationRoutes from './routes/organization.routes.js';
import auditRoutes from './routes/audit.routes.js';
import siteInspectionsRoutes from './routes/site-inspections.routes.js';
import investmentSitesRoutes from './routes/investment-sites.routes.js';
import investmentAreasRoutes from './routes/investment-areas.routes.js';
import investmentGeometryApprovalsRoutes from './routes/investment-geometry-approvals.routes.js';
import investmentExecutiveDashboardRoutes from './routes/investment-executive-dashboard.routes.js';
import investmentOpportunitiesRoutes from './routes/investment-opportunities.routes.js';
import assetsRoutes from './routes/assets.routes.js';
import assetCyclesRoutes from './routes/asset-cycles.routes.js';
import assetsFastRoutes from './routes/assets-fast.routes.js';
import contractsFollowUpRoutes from './routes/contracts-followup.routes.js';
import transactionFollowUpRoutes from './routes/transaction-followup.routes.js';
import mosquesRoutes, { mosquesPublicRoutes } from './routes/mosques.routes.js';
import mosqueJobImportRoutes from './routes/mosques-job-import.routes.js';
import accountingTransformationRoutes from './routes/accounting-transformation.routes.js';
import accountingCyclesRoutes from './routes/accounting-cycles.routes.js';
import accountingCycleReimportRoutes from './routes/accounting-cycle-reimport.routes.js';
import accountingCycleReviewPolicyRoutes from './routes/accounting-cycle-review-policy.routes.js';
import accountingCycleTemplateRoutes from './routes/accounting-cycle-template.routes.js';
import accountingTemplateVersionsRoutes from './routes/accounting-template-versions.routes.js';
import accountingAssetClassificationRoutes from './routes/accounting-asset-classification.routes.js';
import accountingHierarchyRoutes from './routes/accounting-hierarchy.routes.js';
import accountingBaselineResetRoutes from './routes/accounting-baseline-reset.routes.js';
import accountingEvidenceAuditAdminRoutes from './routes/accounting-evidence-audit-admin.routes.js';
import {
  requireAdmin,
  requireAuth,
  requirePermission,
  requireRecordPermission,
  requireAttachmentPermission,
  requireUploadPermission,
} from './middleware/auth.js';
import { auditTrail } from './middleware/audit.js';
import { createOperationalMonitoringMiddleware } from './services/operationalMonitoring.service.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';

export const app = express();

const configuredOrigins = [
  ...(process.env.FRONTEND_URL || '').split(','),
  ...(process.env.CORS_ORIGINS || '').split(','),
]
  .map((value) => value.trim().replace(/\/$/, ''))
  .filter(Boolean);

const allowAnyOrigin = configuredOrigins.includes('*') || configuredOrigins.length === 0;

app.set('trust proxy', true);
app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowAnyOrigin || configuredOrigins.includes(origin.replace(/\/$/, ''))) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin not allowed by CORS'));
    },
    credentials: false,
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(createOperationalMonitoringMiddleware());
// Log only the API module, never raw URLs/query strings or record identifiers.
app.use(morgan((tokens, req, res) => {
  const segments = String(req.path || '').split('/').filter(Boolean);
  const candidate = segments[0] === 'api' ? segments[1] : 'other';
  const module = /^[a-z][a-z0-9-]{0,39}$/.test(candidate || '') ? candidate : 'other';
  return `${tokens.method(req, res)} /api/${module} ${tokens.status(req, res)} ${tokens['response-time'](req, res)}ms`;
}));

app.get('/', (_req, res) => {
  res.json({
    name: 'IAU Deeds and Lands API',
    status: 'running',
  });
});

app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/digital-twin', requireAuth, digitalTwinRoutes);
app.use('/api/mosques/public', mosquesPublicRoutes);

app.use('/api/audit', requireAuth, requireAdmin, auditRoutes);
app.use('/api/users', requireAuth, auditTrail('users'), usersRoutes);
app.use(
  '/api/organization-units',
  requireAuth,
  auditTrail('organization_units'),
  organizationRoutes
);

app.use(
  '/api/deeds',
  requireAuth,
  auditTrail('deeds'),
  requirePermission('deeds'),
  deedsRoutes
);

app.use(
  '/api/vacant-lands',
  requireAuth,
  auditTrail('vacant_lands'),
  requirePermission('vacant_lands'),
  vacantLandsRoutes
);

app.use(
  '/api/assets-fast',
  requireAuth,
  requirePermission('assets'),
  assetsFastRoutes
);

app.use(
  '/api/assets/cycles',
  requireAuth,
  auditTrail('assets'),
  requirePermission('assets'),
  assetCyclesRoutes
);

app.use(
  '/api/assets',
  requireAuth,
  auditTrail('assets'),
  requirePermission('assets'),
  assetsRoutes
);

app.use(
  '/api/attachments',
  requireAuth,
  auditTrail('attachments'),
  requireAttachmentPermission,
  attachmentsRoutes
);

app.use(
  '/api/uploads',
  requireAuth,
  requireUploadPermission,
  auditTrail('uploads'),
  uploadsRoutes
);

app.use(
  '/api/records',
  requireAuth,
  auditTrail('records'),
  requireRecordPermission,
  recordsRoutes
);

app.use(
  '/api/archive',
  requireAuth,
  auditTrail('archive'),
  requirePermission('archive'),
  archiveRoutes
);

app.use(
  '/api/contracts/follow-up',
  requireAuth,
  auditTrail('contracts_followup'),
  contractsFollowUpRoutes
);

app.use(
  '/api/transaction-follow-up',
  requireAuth,
  auditTrail('transaction_follow_up'),
  requirePermission('transaction_follow_up'),
  transactionFollowUpRoutes
);

app.use(
  '/api/site-inspections',
  requireAuth,
  auditTrail('site_inspections'),
  requirePermission('site_inspections'),
  siteInspectionsRoutes
);

app.use(
  '/api/investment-sites',
  requireAuth,
  auditTrail('investments'),
  requirePermission('investments'),
  investmentSitesRoutes
);

app.use(
  '/api/investment-areas',
  requireAuth,
  auditTrail('investments'),
  requirePermission('investments'),
  investmentAreasRoutes
);

app.use(
  '/api/investment-geometry-approvals',
  requireAuth,
  requirePermission('investments'),
  investmentGeometryApprovalsRoutes
);

app.use(
  '/api/investment-executive-dashboard',
  requireAuth,
  requirePermission('investments'),
  investmentExecutiveDashboardRoutes
);

app.use(
  '/api/investment-opportunities',
  requireAuth,
  auditTrail('investments'),
  requirePermission('investments'),
  investmentOpportunitiesRoutes
);

app.use(
  '/api/mosques/job-import',
  requireAuth,
  auditTrail('mosques'),
  requirePermission('mosques'),
  mosqueJobImportRoutes
);

// The central buildings registry shares endpoints with the mosque module, but
// its staff permissions are managed independently. Keep existing mosque-unit
// access while allowing explicitly granted central_buildings permissions.
const requireMosquesOrCentralBuildings = (req, res, next) => {
  const registryPath = /^\/(?:buildings|building-deeds)(?:\/|$)/.test(req.path);
  if (!registryPath || req.authUser?.role === 'admin') {
    return requirePermission('mosques')(req, res, next);
  }

  const action = {
    GET: 'canView',
    HEAD: 'canView',
    POST: 'canAdd',
    PUT: 'canEdit',
    PATCH: 'canEdit',
    DELETE: 'canDelete',
  }[req.method.toUpperCase()];

  const registryGrant = req.authUser?.permissions?.find(
    (permission) => permission.module === 'central_buildings'
  );

  // Photos and documents belong to the edit workflow of an existing
  // building, not to deletion of the entire building record.
  // Route handlers additionally verify the current user created the
  // building (or is an administrator) before changing any media.
  const mediaPath = /^\/buildings\/[^/]+\/(?:photos|documents)(?:\/|$)/.test(req.path);
  if (mediaPath && req.method === 'POST' && (registryGrant?.canEdit || registryGrant?.canAdd)) return next();
  if (mediaPath && ['DELETE', 'PATCH'].includes(req.method) && registryGrant?.canEdit) return next();

  if (action && registryGrant?.[action]) return next();
  return requirePermission('mosques')(req, res, next);
};

app.use(
  '/api/mosques',
  requireAuth,
  auditTrail('mosques'),
  requireMosquesOrCentralBuildings,
  mosquesRoutes
);

app.use(
  '/api/accounting-transformation/asset-classification',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingAssetClassificationRoutes
);

// Template snapshots are resolved before generic cycle handlers so every open
// cycle is permanently tied to the official Excel version in use at that time.
app.use(
  '/api/accounting-transformation/cycles',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingCycleTemplateRoutes
);

// Draft re-import reconciliation must run before the legacy cycle router so that
// repeated departmental files can update existing draft rows instead of being
// treated as unconditional duplicates.
app.use(
  '/api/accounting-transformation/cycles',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingCycleReimportRoutes
);

// Review policy runs before the legacy cycle actions. It auto-resolves records
// that are unchanged from the approved base cycle while keeping new/modified
// records in the human review workflow.
app.use(
  '/api/accounting-transformation/cycles',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingCycleReviewPolicyRoutes
);

app.use(
  '/api/accounting-transformation/cycles',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingCyclesRoutes
);

app.use(
  '/api/accounting-transformation/hierarchy',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingHierarchyRoutes
);

// Administrative accounting tools live under /admin and require administrator role.
app.use(
  '/api/accounting-transformation/admin',
  requireAuth,
  requireAdmin,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingEvidenceAuditAdminRoutes
);

// Destructive baseline reset is isolated under /admin and also checks role=admin
// inside the route. It preserves official templates, permissions and audit history.
app.use(
  '/api/accounting-transformation/admin',
  requireAuth,
  requireAdmin,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingBaselineResetRoutes
);

// Versioned official-template management must run before the legacy transformation
// router, whose original template endpoints remain only as a compatibility fallback.
app.use(
  '/api/accounting-transformation',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingTemplateVersionsRoutes
);

app.use(
  '/api/accounting-transformation',
  requireAuth,
  auditTrail('accounting_transformation'),
  requirePermission('accounting_transformation'),
  accountingTransformationRoutes
);

app.use(notFound);
app.use(errorHandler);
