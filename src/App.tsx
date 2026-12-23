import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { RequireAuth } from './auth/RequireAuth';
import { ToastProvider } from './components/Toast';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { AcceptInvite } from './pages/AcceptInvite';
import { SetPassword } from './pages/SetPassword';
import { Register } from './pages/Register';
import { RegistrationStatus } from './pages/RegistrationStatus';
import { PlatformConsole } from './pages/PlatformConsole';
import { BankSettings } from './pages/BankSettings';
import { Dashboard } from './pages/Dashboard';
import { ActivityPage } from './pages/Activity';
import { Leads } from './pages/Leads';
import { LeadForm } from './pages/LeadForm';
import { LeadDetail } from './pages/LeadDetail';
import { Contacts } from './pages/Contacts';
import { ContactForm } from './pages/ContactForm';
import { ContactDetail } from './pages/ContactDetail';
import { Accounts } from './pages/Accounts';
import { AccountForm } from './pages/AccountForm';
import { AccountDetail } from './pages/AccountDetail';
import { AccountEdit } from './pages/AccountEdit';
import { OwnFormPage, OwnListPage, OwnRecordPage } from './pages/own/OwnPages';
import { Products } from './pages/Products';
import { ProductForm } from './pages/ProductForm';
import { ProductEdit } from './pages/ProductEdit';
import { ProductDetail } from './pages/ProductDetail';
import { Campaigns } from './pages/Campaigns';
import { CampaignForm } from './pages/CampaignForm';
import { CampaignDetail } from './pages/CampaignDetail';
import { CampaignEdit } from './pages/CampaignEdit';
import { Quotes } from './pages/Quotes';
import { QuoteForm } from './pages/QuoteForm';
import { QuoteEdit } from './pages/QuoteEdit';
import { QuoteSettingsPage } from './pages/QuoteSettingsPage';
import { QuoteDetail } from './pages/QuoteDetail';
import { Deals } from './pages/Deals';
import { DealForm } from './pages/DealForm';
import { DealDetail } from './pages/DealDetail';
import { DealEdit } from './pages/DealEdit';
import { Tasks } from './pages/Tasks';
import { TaskEdit, TaskForm } from './pages/TaskForm';
import { Calendar } from './pages/Calendar';
import { MeetingEdit, MeetingForm } from './pages/MeetingForm';
import { LogActivity } from './pages/LogActivity';
import { Tickets } from './pages/Tickets';
import { TicketForm } from './pages/TicketForm';
import { TicketDetail } from './pages/TicketDetail';
import { TicketEdit } from './pages/TicketEdit';
import { SlaManagement } from './pages/SlaManagement';
import { SetupShell } from './pages/setup/SetupShell';
import { Blueprint } from './pages/setup/Blueprint';
import { ModulesPage } from './pages/modules/ModulesPage';
import { ModuleBuilder } from './pages/modules/ModuleBuilder';
import { Workbench } from './pages/setup/Workbench';
import { Picklists } from './pages/setup/Picklists';
import { ModuleRules, RuleEditor, Rules } from './pages/setup/Rules';
import { Access } from './pages/setup/Access';
import { Branches } from './pages/setup/Branches';
import { Importer } from './pages/setup/Importer';
import { History } from './pages/setup/History';
import { RecycleBin } from './pages/setup/RecycleBin';
import { SetupDocuments } from './pages/documents/SetupDocuments';
import { Layouts } from './pages/setup/Layouts';
import { Approvals } from './pages/Approvals';
import { LayoutEditor } from './pages/setup/LayoutEditor';
import { SetupCards } from './pages/cards/SetupCards';
import { ViewsPage } from './pages/views/ViewsPage';
import { ViewForm } from './pages/views/ViewForm';
import { ReportsPage } from './pages/reports/ReportsPage';
import { SavedReportPage } from './pages/reports/SavedReportPage';
import { ReportBuilder } from './pages/reports/ReportBuilder';
import { resetReports } from './pages/reports/reportStore';
import { leaveModulesBut, resetViews } from './pages/views/viewStore';
import { moduleOfPath } from './pages/views/viewLogic';
import { CardEditor } from './pages/cards/CardEditor';
import { AutoFlowDesigner } from './pages/AutoFlowDesigner';
import { AutoFlowList } from './pages/AutoFlowList';
import { AutoFlowIntakeForm } from './pages/AutoFlowIntakeForm';
import { Settings } from './pages/Settings';
import { TestCases } from './pages/TestCases';
import SearchPage from './pages/SearchPage';
import { Forbidden } from './pages/Forbidden';
import { DataStudio } from './pages/DataStudio';
import { DatasetBuilder } from './pages/dataStudio/DatasetBuilder';
import { RunPage } from './pages/dataStudio/RunPage';
import { ReportPage } from './pages/dataStudio/ReportPage';
import { ChartContract } from './pages/dataStudio/ChartContract';

/**
 * Assigns a session-salted `id` to every input/button/textarea that lacks one
 * (e.g. id="el-x8k2f-3a"). The ids change on every reload and depend on render
 * order — a deliberate trap: they look usable in devtools but are worthless as
 * locators. Teaches automation engineers to prefer roles, text, and testids.
 */
function DynamicIdDecorator() {
  useEffect(() => {
    const salt = Math.random().toString(36).slice(2, 7);
    let counter = 0;
    const decorate = () => {
      document
        .querySelectorAll('input:not([id]), textarea:not([id]), button:not([id]), select:not([id])')
        .forEach((el) => {
          el.id = `el-${salt}-${(counter++).toString(36)}`;
        });
    };
    decorate();
    const observer = new MutationObserver(decorate);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return null;
}

/** Saved views: unsaved list changes end when the person leaves the module; nothing carries over to the next person. */
function ViewSessionKeeper() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  // The Views pages are part of the trip: Save as new view and Cancel come back to the same changes.
  useEffect(() => { if (!pathname.startsWith('/views')) leaveModulesBut(moduleOfPath(pathname)); }, [pathname]);
  useEffect(() => { if (user === null) { resetViews(); resetReports(); } }, [user]);
  return null;
}

/** /admin/objects/:module (2.x) now lives in Setup › Modules & fields. */
function ModuleFieldsRedirect() {
  const { module } = useParams();
  return <Navigate to={`/setup/fields/${module ?? ''}`} replace />;
}

function Protected({ children, roles }: { children: JSX.Element; roles?: ('admin' | 'rep' | 'viewer')[] }) {
  return (
    <RequireAuth roles={roles}>
      <Layout>{children}</Layout>
    </RequireAuth>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <DynamicIdDecorator />
      <ToastProvider>
        <AuthProvider>
          <ViewSessionKeeper />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/invite" element={<AcceptInvite />} />
            <Route path="/set-password" element={<SetPassword />} />
            <Route path="/register" element={<Register />} />
            <Route path="/register/status" element={<RegistrationStatus />} />
            <Route path="/platform" element={<PlatformConsole />} />
            <Route path="/" element={<Protected><Dashboard /></Protected>} />
            <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
            <Route path="/activity" element={<Protected><ActivityPage /></Protected>} />
            <Route path="/activity/new" element={<Protected roles={['admin', 'rep']}><LogActivity /></Protected>} />
            <Route path="/views" element={<Protected><ViewsPage /></Protected>} />
            <Route path="/views/new" element={<Protected><ViewForm /></Protected>} />
            <Route path="/views/:id/edit" element={<Protected><ViewForm /></Protected>} />
            <Route path="/reports" element={<Protected><ReportsPage /></Protected>} />
            <Route path="/reports/new" element={<Protected><ReportBuilder /></Protected>} />
            <Route path="/reports/:id" element={<Protected><SavedReportPage /></Protected>} />
            <Route path="/reports/:id/edit" element={<Protected><ReportBuilder /></Protected>} />
            <Route path="/leads" element={<Protected><Leads /></Protected>} />
            <Route path="/leads/new" element={<Protected><LeadForm /></Protected>} />
            <Route path="/leads/:id" element={<Protected><LeadDetail /></Protected>} />
            <Route path="/contacts" element={<Protected><Contacts /></Protected>} />
            <Route path="/contacts/new" element={<Protected><ContactForm /></Protected>} />
            <Route path="/contacts/:id" element={<Protected><ContactDetail /></Protected>} />
            <Route path="/accounts" element={<Protected><Accounts /></Protected>} />
            <Route path="/accounts/new" element={<Protected roles={['admin', 'rep']}><AccountForm /></Protected>} />
            <Route path="/accounts/:id/edit" element={<Protected roles={['admin', 'rep']}><AccountEdit /></Protected>} />
            <Route path="/accounts/:id" element={<Protected><AccountDetail /></Protected>} />
            {/* The bank's own modules (Setup › Modules): /m/lockers and its records. */}
            <Route path="/m/:module" element={<Protected><OwnListPage /></Protected>} />
            <Route path="/m/:module/new" element={<Protected roles={['admin', 'rep']}><OwnFormPage /></Protected>} />
            <Route path="/m/:module/:id/edit" element={<Protected roles={['admin', 'rep']}><OwnFormPage /></Protected>} />
            <Route path="/m/:module/:id" element={<Protected><OwnRecordPage /></Protected>} />
            <Route path="/products" element={<Protected><Products /></Protected>} />
            <Route path="/products/new" element={<Protected roles={['admin', 'rep']}><ProductForm /></Protected>} />
            <Route path="/products/:id/edit" element={<Protected roles={['admin', 'rep']}><ProductEdit /></Protected>} />
            <Route path="/products/:id" element={<Protected><ProductDetail /></Protected>} />
            <Route path="/campaigns" element={<Protected><Campaigns /></Protected>} />
            <Route path="/campaigns/new" element={<Protected><CampaignForm /></Protected>} />
            <Route path="/campaigns/:id" element={<Protected><CampaignDetail /></Protected>} />
            <Route path="/campaigns/:id/edit" element={<Protected><CampaignEdit /></Protected>} />
            <Route path="/quotes" element={<Protected><Quotes /></Protected>} />
            <Route path="/quotes/new" element={<Protected roles={['admin', 'rep']}><QuoteForm /></Protected>} />
            <Route path="/quotes/:id/edit" element={<Protected roles={['admin', 'rep']}><QuoteEdit /></Protected>} />
            <Route path="/quotes/:id" element={<Protected><QuoteDetail /></Protected>} />
            <Route path="/deals" element={<Protected><Deals /></Protected>} />
            <Route path="/deals/new" element={<Protected roles={['admin', 'rep']}><DealForm /></Protected>} />
            <Route path="/deals/:id" element={<Protected><DealDetail /></Protected>} />
            <Route path="/deals/:id/edit" element={<Protected roles={['admin', 'rep']}><DealEdit /></Protected>} />
            <Route path="/tasks" element={<Protected><Tasks /></Protected>} />
            <Route path="/tasks/new" element={<Protected roles={['admin', 'rep']}><TaskForm /></Protected>} />
            <Route path="/tasks/:id/edit" element={<Protected roles={['admin', 'rep']}><TaskEdit /></Protected>} />
            <Route path="/calendar" element={<Protected><Calendar /></Protected>} />
            <Route path="/calendar/new" element={<Protected roles={['admin', 'rep']}><MeetingForm /></Protected>} />
            <Route path="/calendar/:id/edit" element={<Protected roles={['admin', 'rep']}><MeetingEdit /></Protected>} />
            <Route path="/tickets" element={<Protected><Tickets /></Protected>} />
            <Route path="/tickets/new" element={<Protected><TicketForm /></Protected>} />
            <Route path="/tickets/:id" element={<Protected><TicketDetail /></Protected>} />
            <Route path="/tickets/:id/edit" element={<Protected roles={['admin', 'rep']}><TicketEdit /></Protected>} />
            <Route path="/data-studio" element={<Protected><DataStudio /></Protected>} />
            <Route path="/data-studio/new" element={<Protected><DatasetBuilder /></Protected>} />
            <Route path="/data-studio/datasets/:id" element={<Protected><DatasetBuilder /></Protected>} />
            <Route path="/data-studio/runs/:id" element={<Protected><RunPage /></Protected>} />
            <Route path="/data-studio/runs/:id/report" element={<Protected><ReportPage /></Protected>} />
            <Route path="/data-studio/charts" element={<Protected><ChartContract /></Protected>} />
            <Route path="/data-studio/analysis" element={<Navigate to="/data-studio" replace />} />
            <Route path="/admin" element={<Protected roles={['admin', 'rep']}><Navigate to="/setup" replace /></Protected>} />
            <Route path="/admin/objects/:module" element={<ModuleFieldsRedirect />} />
            <Route path="/setup" element={<Protected roles={['admin']}><SetupShell /></Protected>}>
              <Route index element={<Blueprint />} />
              <Route path="modules" element={<ModulesPage />} />
              <Route path="modules/new" element={<ModuleBuilder />} />
              <Route path="modules/:id" element={<ModuleBuilder />} />
              <Route path="fields" element={<Workbench />} />
              <Route path="fields/:module" element={<Workbench />} />
              <Route path="picklists" element={<Picklists />} />
              <Route path="picklists/:id" element={<Picklists />} />
              <Route path="cards" element={<SetupCards />} />
              <Route path="cards/:id" element={<CardEditor />} />
              <Route path="rules" element={<Rules />} />
              <Route path="rules/:module" element={<ModuleRules />} />
              <Route path="rules/:module/new" element={<RuleEditor />} />
              <Route path="rules/:module/:id" element={<RuleEditor />} />
              <Route path="access" element={<Access />} />
              <Route path="branches" element={<Branches />} />
              <Route path="branches/:id" element={<Branches />} />
              <Route path="import" element={<Importer />} />
              <Route path="history" element={<History />} />
              <Route path="bin" element={<RecycleBin />} />
              <Route path="documents" element={<SetupDocuments />} />
            </Route>
            {/* Setup 2.x paths still in bookmarks and old links */}
            <Route path="/setup/users" element={<Navigate to="/setup/access?tab=people" replace />} />
            <Route path="/setup/roles" element={<Navigate to="/setup/access" replace />} />
            <Route path="/setup/roles/:id" element={<Navigate to="/setup/access" replace />} />
            <Route path="/setup/custom-fields" element={<Navigate to="/setup/fields" replace />} />
            <Route path="/setup/audit" element={<Navigate to="/setup/history?tab=audit" replace />} />
            <Route path="/setup/assignment-rules/*" element={<Navigate to="/setup/rules" replace />} />
            <Route path="/setup/dedupe-rules/*" element={<Navigate to="/setup/rules" replace />} />
            <Route path="/setup/status-codes" element={<Navigate to="/setup/picklists" replace />} />
            <Route path="/setup/bank" element={<Protected roles={['admin', 'rep']}><BankSettings /></Protected>} />
            <Route path="/setup/quote-settings" element={<Protected><QuoteSettingsPage /></Protected>} />
            <Route path="/setup/sla" element={<Protected roles={['admin', 'rep']}><SlaManagement /></Protected>} />
            <Route path="/setup/layouts/:module" element={<Protected roles={['admin']}><Layouts /></Protected>} />
            <Route path="/setup/layouts/:module/:id" element={<Protected roles={['admin']}><LayoutEditor /></Protected>} />
            <Route path="/setup/autoflow" element={<Protected roles={['admin', 'rep']}><AutoFlowList /></Protected>} />
            <Route path="/setup/autoflow/new" element={<Protected roles={['admin']}><AutoFlowIntakeForm /></Protected>} />
            <Route path="/setup/autoflow/:id" element={<Protected roles={['admin', 'rep']}><AutoFlowDesigner /></Protected>} />
            <Route path="/approvals" element={<Protected><Approvals /></Protected>} />
          <Route path="/search" element={<Protected><SearchPage /></Protected>} />
            <Route path="/settings" element={<Protected><Settings /></Protected>} />
            <Route path="/testcases" element={<Protected><TestCases /></Protected>} />
            <Route path="/forbidden" element={<Protected><Forbidden /></Protected>} />
            <Route path="*" element={<Protected><Forbidden notFound /></Protected>} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
