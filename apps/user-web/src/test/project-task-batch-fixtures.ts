import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { vi, type Mock } from "vitest";

import type { TimeEntriesClient } from "@/services/time-entries-client";

// Legacy fixtures specify each project's response in sequence. Reuse that data
// while exposing the batch transport as a separate spy.
export function batchResultsFromTaskFixtures(
  projectTasks: TimeEntriesClient["listProjectTasks"],
  visibleProjects: Mock<TimeEntriesClient["listVisibleProjects"]>,
  getCurrentProjects?: () => ProjectResponse[] | undefined,
) {
  return vi.fn<TimeEntriesClient["listProjectTasksBatch"]>(async (projectIds) => {
    const currentProjects = getCurrentProjects?.()
      ?? await visibleProjects.mock.results.at(-1)?.value
      ?? [];
    return {
      results: await Promise.all(projectIds.map(async (projectId) => {
        const tasks: TaskResponse[] = await projectTasks(projectId);
        const accessScope = currentProjects.find((project: ProjectResponse) => project.id === projectId)?.accessScope
          ?? tasks[0]?.accessScope
          ?? "project";
        return { projectId, accessScope, tasks };
      })),
    };
  });
}
