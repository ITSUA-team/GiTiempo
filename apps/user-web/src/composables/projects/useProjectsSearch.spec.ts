import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { computed, effectScope, nextTick, ref } from "vue";
import { describe, expect, it } from "vitest";

import { useProjectsSearch } from "./useProjectsSearch";

function project(id: string): ProjectResponse {
  return { id, name: `Project ${id}` } as ProjectResponse;
}

function task(id: string, projectId: string): TaskResponse {
  return { id, projectId, title: `Task ${id}` } as TaskResponse;
}

describe("useProjectsSearch", () => {
  it("reconciles a selected task beyond the ten default suggestions by ID", async () => {
    const projectA = project("project-a");
    const tasks = Array.from({ length: 12 }, (_, index) => task(`task-${index}`, projectA.id));
    const projects = ref([projectA]);
    const lists = ref<Record<string, TaskResponse[]>>({ [projectA.id]: tasks });
    const scope = effectScope();
    const search = scope.run(() => useProjectsSearch(computed(() => projects.value), computed(() => lists.value)))!;
    search.handleSearchComplete("");
    expect(search.searchSuggestions.value).toHaveLength(10);
    expect(search.searchSuggestions.value.some(({ id }) => id === "task:task-11")).toBe(false);
    search.handleSearchComplete("Task task-11");
    search.setSearchValue(search.searchSuggestions.value[0]!);
    expect(search.selectedSearchValue.value).toMatchObject({ id: "task:task-11" });

    lists.value = { [projectA.id]: tasks.map((entry) => entry.id === "task-11"
      ? { ...entry, title: "Renamed task" }
      : entry) };
    await nextTick();
    expect(search.selectedSearchValue.value).toMatchObject({ id: "task:task-11", label: "Renamed task" });
    expect(search.filteredProjectGroups.value[0]?.tasks.map(({ title }) => title)).toEqual(["Renamed task"]);
    expect(search.searchSuggestions.value).toEqual([expect.objectContaining({ id: "task:task-11", label: "Renamed task" })]);

    lists.value = { [projectA.id]: tasks.filter(({ id }) => id !== "task-11") };
    await nextTick();
    expect(search.selectedSearchValue.value).toBeNull();
    expect(search.searchSuggestions.value).toEqual([]);
    expect(search.filteredProjectGroups.value[0]?.tasks).toHaveLength(11);
    scope.stop();
  });

  it("removes revoked project and task suggestions without clearing valid selections", async () => {
    const projects = ref([project("project-a"), project("project-b")]);
    const tasksByProjectId = ref<Record<string, TaskResponse[]>>({
      "project-a": [task("task-a", "project-a")],
      "project-b": [task("task-b", "project-b")],
    });
    const scope = effectScope();
    const search = scope.run(() => useProjectsSearch(
      computed(() => projects.value),
      computed(() => tasksByProjectId.value),
    ))!;

    search.handleSearchComplete("");
    const revokedTask = search.searchSuggestions.value.find(
      (suggestion) => suggestion.id === "task:task-a",
    );
    const validProject = search.searchSuggestions.value.find(
      (suggestion) => suggestion.id === "project:project-b",
    );
    expect(revokedTask).toBeDefined();
    expect(validProject).toBeDefined();

    search.setSearchValue(revokedTask ?? null);
    projects.value = [project("project-b")];
    tasksByProjectId.value = { "project-b": [task("task-b", "project-b")] };
    await nextTick();

    expect(search.selectedSearchValue.value).toBeNull();
    expect(search.searchSuggestions.value.map((suggestion) => suggestion.id)).toEqual([
      "project:project-b",
      "task:task-b",
    ]);

    search.setSearchValue(validProject ?? null);
    await nextTick();
    expect(search.selectedSearchValue.value).toEqual(validProject);
    scope.stop();
  });
});
