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

export interface GraphQLContext {
  db: DatabaseSync;
  projectById: DataLoader<string, ProjectRow | null>;
  usersById: DataLoader<string, UserRow | null>;
  tasksByProjectId: DataLoader<string, TaskRow[]>;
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

  const tasksByProjectId = new DataLoader<string, TaskRow[]>(
    async (projectIds) => {
      const tasks = findTasksByProjectIds(db, projectIds) as TaskRow[];

      const tasksByProjectId = new Map<string, TaskRow[]>();

      for (const task of tasks) {
        if (task.projectId === null) continue;

        const projectTasks = tasksByProjectId.get(task.projectId) ?? [];
        projectTasks.push(task);
        tasksByProjectId.set(task.projectId, projectTasks);
      }

      return projectIds.map(
        projectId => tasksByProjectId.get(projectId) ?? []
      );

    }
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