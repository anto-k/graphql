import { GraphQLError } from 'graphql';
import type { GraphQLContext } from './context.js';
import { createDemoTask, deleteDemoTask, findTaskById, findTasks, updateDemoTask } from './repositories/tasks.js';
import { findProjectById, createProject } from './repositories/projects.js';
import { createUser, findUserById } from './repositories/users.js';

type StatusEnum = 'TODO' | 'IN_PROGRESS' | 'DONE';

export const resolvers = {
  Query: {
    hello: () => 'Hello, GraphQL!',
    demoTask: (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      return findTaskById(context.db, args.id);
    },
    demoTasks: (_parent: unknown, args: { projectId?: string | null, assigneeId?: string | null, limit?: number | null, offset?: number | null }, context: GraphQLContext) => {
      const limit = args.limit ?? 20;
      const offset = args.offset ?? 0;
      if (limit < 1 || limit > 100 || offset < 0) {
        throw new GraphQLError('Invalid limit or offset', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      return findTasks(context.db, args.projectId, args.assigneeId, limit, offset);
    },
    project: (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      return findProjectById(context.db, args.id);
    }
  },
  Mutation: {
    createDemoTask: (_parent: unknown, args: { input: { title: string, assigneeId?: string | null, projectId?: string | null, status?: StatusEnum | null } }, context: GraphQLContext) => {
      const title = args.input.title.trim();
      const assigneeId = args.input.assigneeId ?? null;
      const projectId = args.input.projectId ?? null;
      if (args.input.status === null) {
        throw new GraphQLError('Invalid status value', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      if (assigneeId !== null && !findUserById(context.db, assigneeId)) {
        throw new GraphQLError('Assignee not found', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      if (title.length < 1) {
        throw new GraphQLError('Title must not be empty', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      if (projectId !== null && !findProjectById(context.db, projectId)) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      const status = args.input.status ?? 'TODO';
      const task = createDemoTask(context.db, crypto.randomUUID(), title, assigneeId, projectId, status);
      context.tasksByProjectId.clearAll();
      return task;
    },
    createProject: (_parent: unknown, args: { input: { name: string } }, context: GraphQLContext) => {
      const name = args.input.name.trim();
      if (name.length < 1) {
        throw new GraphQLError('Project name must not be empty', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      return createProject(context.db, crypto.randomUUID(), name);

    },
    createUser: (_parent: unknown, args: { input: { name: string } }, context: GraphQLContext) => {
      const name = args.input.name.trim();
      if (name.length < 1) {
        throw new GraphQLError('User name must not be empty', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      return createUser(context.db, crypto.randomUUID(), name);
    },
    updateDemoTask: (_parent: unknown, args: { id: string, input: { title?: string | null, assigneeId?: string | null, projectId?: string | null, status?: StatusEnum | null } }, context: GraphQLContext) => {
      const task = findTaskById(context.db, args.id);
      if (!task) {
        return null
      }
      if (
        args.input.title === null ||
        (args.input.title !== undefined && args.input.title.trim().length === 0)
      ) {
        throw new GraphQLError('Title must not be empty', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      const title = args.input.title?.trim();
      const assigneeId = args.input.assigneeId;
      const projectId = args.input.projectId;
      if (assigneeId !== undefined &&
        assigneeId !== null && !findUserById(context.db, assigneeId)) {
        throw new GraphQLError('Assignee not found', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      if (projectId !== undefined && projectId !== null && !findProjectById(context.db, projectId)) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      const status = args.input.status;
      if (status === null) {
        throw new GraphQLError('Invalid status value', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      const updatedTask = updateDemoTask(context.db, args.id, title, assigneeId, projectId, status);
      if (updatedTask) context.tasksByProjectId.clearAll();
      return updatedTask;
    },
    deleteDemoTask: (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const deleted = deleteDemoTask(context.db, args.id);
      if (deleted) context.tasksByProjectId.clearAll();
      return deleted;
    }
  },
  Task: {
    project: (parent: { projectId: string | null }, _args: unknown, context: GraphQLContext) => {
      if (parent.projectId === null) {
        return null;
      }

      return context.projectById.load(parent.projectId);
    },
    assignee: (parent: { assigneeId: string | null }, _args: unknown, context: GraphQLContext) => {
      if (parent.assigneeId === null) {
        return null;
      }
      return context.usersById.load(parent.assigneeId);
    }
  },
  Project: {
    tasks: (parent: { id: string }, args: { limit?: number | null, offset?: number | null }, context: GraphQLContext) => {
      const limit = args.limit ?? 20;
      const offset = args.offset ?? 0;
      if (limit < 1 || limit > 100 || offset < 0) {
        throw new GraphQLError('Invalid limit or offset', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      return context.tasksByProjectId.load({ projectId: parent.id, limit, offset });
    }
  }
};