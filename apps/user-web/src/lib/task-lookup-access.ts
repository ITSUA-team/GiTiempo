import type { ProjectResponse, TaskResponse, TimeEntryListResponse } from "@gitiempo/shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { ProjectTaskBatchError } from "./project-task-batch";
import type { QueryClient } from "@tanstack/vue-query";

import { readProjectTaskDetailQueryKey, readProjectTasksQueryKey, readTimeEntryListQueryKey, timeEntriesKeys, userProjectsKeys, type UserServerStateScope } from "./query-keys";

interface ProjectTaskLookupAccess {
  checkedAt: number;
  taskIds: string[] | null;
  omittedTaskIds: string[];
}

export interface TaskLookupAccess {
  projects: Record<string, ProjectTaskLookupAccess>;
  deniedTaskIds: Record<string, true>;
  temporarilyUnavailable?: Record<string, true>;
  blockedProjects?: Record<string, true>;
}

function projectAccessKey(projectId: string, accessScope: unknown): string {
  return JSON.stringify([projectId, accessScope]);
}

export function maySuggestHistoricalTask(
  access: TaskLookupAccess | undefined,
  project: ProjectResponse,
  taskId: string,
  entryCreatedAt?: string,
): boolean {
  if (access?.blockedProjects?.[project.id] || access?.deniedTaskIds[taskId] || access?.temporarilyUnavailable?.[projectAccessKey(project.id, project.accessScope)]) return false;
  const verdict = access?.projects[projectAccessKey(project.id, project.accessScope)];
  if (!verdict) return true;
  if (verdict.taskIds === null) return false;
  if (verdict.taskIds.includes(taskId)) return true;
  if (verdict.omittedTaskIds.includes(taskId)) return false;

  // A newly created historical record may refer to a task that did not exist
  // when this list was read. Let the picker validate that new evidence.
  return entryCreatedAt !== undefined && Date.parse(entryCreatedAt) > verdict.checkedAt;
}

export function recordTaskLookupOmission(
  client: QueryClient,
  scope: UserServerStateScope,
  project: ProjectResponse,
  taskId: string,
): void {
  client.setQueryData<TaskLookupAccess>(userProjectsKeys.taskLookupAccess(scope), (previous) => {
    const accessKey = projectAccessKey(project.id, project.accessScope);
    const verdict = previous?.projects[accessKey];
    if (!previous || !verdict?.taskIds || verdict.taskIds.includes(taskId) ||
      verdict.omittedTaskIds.includes(taskId)) return previous;
    return {
      ...previous,
      projects: {
        ...previous.projects,
        [accessKey]: { ...verdict, omittedTaskIds: [...verdict.omittedTaskIds, taskId] },
      },
    };
  });
}

export function trackTaskLookupAccess(client: QueryClient): void {
  // Remember accepted access results for the session, including after ordinary
  // project-task queries have garbage-collected. Historical entries aren't
  // proof of current permission to select a task.
  client.setQueryDefaults(["user-web", {}, "task-lookup-access"], { gcTime: Infinity });

  client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const { queryKey, state } = event.query;
    const success = event.action.type === "success";
    // A local cache patch can contain other, obsolete tasks. Only a real
    // server result establishes current lookup permission.
    if (event.action.type === "success" && event.action.manual) return;
    const batchDenied = event.action.type === "error" && state.error instanceof ProjectTaskBatchError && state.error.denied;
    if (!success && !batchDenied && !(event.action.type === "error" && isApiErrorStatus(state.error, [403, 404]))) return;

    const project = readProjectTasksQueryKey(queryKey);
    const taskDetail = readProjectTaskDetailQueryKey(queryKey);
    const scope = project?.scope ?? taskDetail?.scope;
    if (!scope) return;
    if (project && success && !Array.isArray(state.data)) return;

    const key = userProjectsKeys.taskLookupAccess(scope);
    client.setQueryData<TaskLookupAccess>(key, (previous) => {
      const projects = { ...previous?.projects };
      const deniedTaskIds = { ...previous?.deniedTaskIds };
      const temporarilyUnavailable = { ...previous?.temporarilyUnavailable };

      if (project) {
        const accessKey = projectAccessKey(project.projectId, project.accessScope);
        if (batchDenied) {
          temporarilyUnavailable[accessKey] = true;
          return { ...previous, projects, deniedTaskIds, temporarilyUnavailable };
        }
        delete temporarilyUnavailable[accessKey];
        const ids = success ? (state.data as TaskResponse[]).map((task) => task.id) : null;
        const before = projects[accessKey];
        const omitted = new Set(before?.omittedTaskIds ?? []);
        if (ids) {
          const current = new Set(ids);
          // Known historical records are evidence of an omission even when
          // the server and browser clocks disagree.
          const histories = client.getQueriesData<TimeEntryListResponse>({
            queryKey: timeEntriesKeys.all(project.scope),
            predicate: (query) => readTimeEntryListQueryKey(query.queryKey) !== null,
          });
          for (const [, history] of histories) {
            for (const entry of history?.items ?? []) {
              if (entry.projectId === project.projectId && !current.has(entry.task.id)) {
                omitted.add(entry.task.id);
              }
            }
          }
          for (const id of before?.taskIds ?? []) {
            if (!current.has(id)) omitted.add(id);
          }
          for (const id of ids) {
            omitted.delete(id);
            delete deniedTaskIds[id];
          }
        }
        projects[accessKey] = {
          checkedAt: success ? state.dataUpdatedAt : state.errorUpdatedAt,
          taskIds: ids,
          omittedTaskIds: [...omitted],
        };
      } else if (taskDetail) {
        if (success) delete deniedTaskIds[taskDetail.taskId];
        else deniedTaskIds[taskDetail.taskId] = true;
      }

      const next: TaskLookupAccess = { ...previous, projects, deniedTaskIds, temporarilyUnavailable };
      if (!Object.keys(temporarilyUnavailable).length) delete next.temporarilyUnavailable;
      return next;
    });
  });
}
