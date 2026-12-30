import {
  type RouteRecordRaw,
  type Router,
  type RouterHistory,
} from 'vue-router';
import type { Pinia } from 'pinia';
import {
  WorkspaceRoles,
  type WorkspaceRole,
} from '@gitiempo/shared';
import { createProtectedRouter } from '@gitiempo/web-shared/router';

import AdminAppShell from '@/components/layout/AdminAppShell.vue';
import { routeNames } from '@/constants/routes';
import LoginView from '@/views/LoginView.vue';
import { pinia } from '@/stores';
import { useAuthStore } from '@/stores/auth';

const AddProjectMockView = () => import('@/views/AddProjectView.vue');
const DashboardView = () => import('@/views/DashboardView.vue');
const ForbiddenView = () => import('@/views/ForbiddenView.vue');
const ForgotPasswordView = () => import('@/views/ForgotPasswordView.vue');
const GithubCallbackView = () => import('@/views/GithubCallbackView.vue');
const InvoiceDetailView = () => import('@/views/InvoiceDetailView.vue');
const InvoicesView = () => import('@/views/InvoicesView.vue');
const MembersView = () => import('@/views/MembersView.vue');
const NotFoundView = () => import('@/views/NotFoundView.vue');
const ProjectsView = () => import('@/views/ProjectsView.vue');
const ProjectEditView = () => import('@/views/ProjectEditView.vue');
const ResetPasswordView = () => import('@/views/ResetPasswordView.vue');
const ReportsView = () => import('@/views/ReportsView.vue');
const SettingsView = () => import('@/views/SettingsView.vue');
const TimeEntriesView = () => import('@/views/TimeEntriesView.vue');

type AdminRouteName = (typeof routeNames)[keyof typeof routeNames];
type AdminNonProductRouteName =
  | typeof routeNames.forbidden
  | typeof routeNames.forgotPassword
  | typeof routeNames.githubCallback
  | typeof routeNames.login
  | typeof routeNames.notFound
  | typeof routeNames.resetPassword;
type AdminProductRouteName = Exclude<AdminRouteName, AdminNonProductRouteName>;

const adminOnlyRoles = [
  WorkspaceRoles.Admin,
] as const satisfies readonly WorkspaceRole[];
const managementRoles = [
  WorkspaceRoles.Admin,
  WorkspaceRoles.PM,
] as const satisfies readonly WorkspaceRole[];

export const adminRouteAllowedRoles = {
  [routeNames.addProject]: adminOnlyRoles,
  [routeNames.dashboard]: managementRoles,
  [routeNames.invoiceDetail]: managementRoles,
  [routeNames.invoices]: managementRoles,
  [routeNames.members]: adminOnlyRoles,
  [routeNames.projectEdit]: adminOnlyRoles,
  [routeNames.projects]: adminOnlyRoles,
  [routeNames.reports]: managementRoles,
  [routeNames.settings]: adminOnlyRoles,
  [routeNames.timeEntries]: managementRoles,
} as const satisfies Record<AdminProductRouteName, readonly WorkspaceRole[]>;

const publicRoutes: RouteRecordRaw[] = [
  {
    path: '/auth/github/callback',
    name: routeNames.githubCallback,
    component: GithubCallbackView,
    meta: {
      allowAuthenticatedGuestFlow: true,
    },
  },
  {
    path: '/auth/forgot-password',
    name: routeNames.forgotPassword,
    component: ForgotPasswordView,
    meta: {
      guestOnly: true,
    },
  },
  {
    path: '/auth/reset-password',
    name: routeNames.resetPassword,
    component: ResetPasswordView,
    meta: {
      allowAuthenticatedGuestFlow: true,
    },
  },
  {
    path: '/login',
    name: routeNames.login,
    component: LoginView,
    meta: {
      guestOnly: true,
    },
  },
];

const protectedRoutes: RouteRecordRaw[] = [
  {
    path: '',
    name: routeNames.dashboard,
    component: DashboardView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.dashboard],
      pageName: 'Dashboard',
    },
  },
  {
    path: 'reports',
    name: routeNames.reports,
    component: ReportsView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.reports],
      pageName: 'Reports',
    },
  },
  {
    path: 'time-entries',
    name: routeNames.timeEntries,
    component: TimeEntriesView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.timeEntries],
      pageName: 'Time Entries',
    },
  },
  {
    path: 'invoices',
    name: routeNames.invoices,
    component: InvoicesView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.invoices],
      pageName: 'Invoices',
      requiresInvoiceViewPermission: true,
    },
  },
  {
    path: 'invoices/:id',
    name: routeNames.invoiceDetail,
    component: InvoiceDetailView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.invoiceDetail],
      pageName: 'Invoices',
      requiresInvoiceViewPermission: true,
    },
  },
  {
    path: 'members',
    name: routeNames.members,
    component: MembersView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.members],
      pageName: 'Members',
    },
  },
  {
    path: 'projects',
    name: routeNames.projects,
    component: ProjectsView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.projects],
      pageName: 'Projects',
    },
  },
  {
    path: 'projects/new',
    name: routeNames.addProject,
    component: AddProjectMockView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.addProject],
      pageName: 'New Project',
    },
  },
  {
    path: 'projects/:id/edit',
    name: routeNames.projectEdit,
    component: ProjectEditView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.projectEdit],
      pageName: 'Project settings',
    },
  },
  {
    path: 'settings',
    name: routeNames.settings,
    component: SettingsView,
    meta: {
      allowedRoles: adminRouteAllowedRoles[routeNames.settings],
      pageName: 'Settings',
    },
  },
];

const standaloneRoutes: RouteRecordRaw[] = [
  {
    path: '/403',
    name: routeNames.forbidden,
    component: ForbiddenView,
    meta: {
      requiresAuth: true,
    },
  },
  {
    path: '/:pathMatch(.*)*',
    name: routeNames.notFound,
    component: NotFoundView,
    meta: {
      requiresAuth: true,
    },
  },
];

export function createAppRouter(options?: {
  history?: RouterHistory;
  pinia?: Pinia;
}): Router {
  const appPinia = options?.pinia ?? pinia;

  const router = createProtectedRouter({
    defaultAuthenticatedRoute: { name: routeNames.dashboard },
    history: options?.history,
    pinia: appPinia,
    routeNames: {
      forbidden: routeNames.forbidden,
      login: routeNames.login,
    },
    routes: {
      protected: protectedRoutes,
      public: publicRoutes,
      standalone: standaloneRoutes,
    },
    shellComponent: AdminAppShell,
    shellMeta: {
      allowedRoles: managementRoles,
    },
    useAuthStore,
  });

  router.beforeEach((to) => {
    if (to.meta.requiresInvoiceViewPermission) {
      const authStore = useAuthStore(appPinia);
      const profile = authStore.profile;
      if (profile?.role === WorkspaceRoles.PM && !profile.canViewInvoices) {
        return { name: routeNames.forbidden };
      }
    }
  });

  return router;
}

export const router = createAppRouter();

export { routeNames };
