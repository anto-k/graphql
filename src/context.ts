import DataLoader from 'dataloader';
import type { DatabaseSync } from 'node:sqlite';
import { findProjectsByIds } from './repositories/projects.js';
import { findUsersByIds } from './repositories/users.js';
import { findTasksByProjectIds } from './repositories/tasks.js';

type ProjectRow = {
  id: string;
  name: string;
};

type UserRow = {
  id: string;
  name: string;
};

type TaskRow = {
  id: string;
  title: string;
  projectId: string | null;
  assigneeId: string | null;
  status: 'TODO' | 'IN_PROGRESS' | 'DONE';
};

type TaskPage = {
  projectId: string;
  limit: number;
  offset: number;
};

export interface GraphQLContext {
  db: DatabaseSync;
  projectById: DataLoader<string, ProjectRow | null>;
  usersById: DataLoader<string, UserRow | null>;
  tasksByProjectId: DataLoader<TaskPage, TaskRow[], string>;
}

export function createContext(db: DatabaseSync): GraphQLContext {
  const projectById = new DataLoader<string, ProjectRow | null>(
    async (ids) => {
      const projects = findProjectsByIds(db, ids) as ProjectRow[];

      const projectsById = new Map(
        projects.map(project => [project.id, project])
      );

      return ids.map(id => projectsById.get(id) ?? null);

    }
  );

  const tasksByProjectId = new DataLoader<TaskPage, TaskRow[], string>(
    async (keys) => {
      const groups = new Map<string, TaskPage[]>();
      for (const key of keys) {
        const pageSettings = JSON.stringify([key.limit, key.offset]);
        const group = groups.get(pageSettings) ?? [];
        group.push(key);
        groups.set(pageSettings, group);
      }

      const results = new Map<TaskPage, TaskRow[]>();
      for (const group of groups.values()) {
        const { limit, offset } = group[0];
        const tasks = findTasksByProjectIds(
          db, group.map(key => key.projectId), limit, offset
        ) as TaskRow[];
        const tasksByProject = new Map<string, TaskRow[]>();
        for (const task of tasks) {
          if (task.projectId === null) continue;
          const projectTasks = tasksByProject.get(task.projectId) ?? [];
          projectTasks.push(task);
          tasksByProject.set(task.projectId, projectTasks);
        }
        for (const key of group) {
          results.set(key, tasksByProject.get(key.projectId) ?? []);
        }
      }

      return keys.map(key => results.get(key) ?? []);
    },
    { cacheKeyFn: key => JSON.stringify([key.projectId, key.limit, key.offset]) }
  );

  const usersById = new DataLoader<string, UserRow | null>(
    async (ids) => {
      const users = findUsersByIds(db, ids) as UserRow[];

      const usersById = new Map(
        users.map(user => [user.id, user])
      );

      return ids.map(id => usersById.get(id) ?? null);
    }
  );

  return { db, projectById, usersById, tasksByProjectId };
}