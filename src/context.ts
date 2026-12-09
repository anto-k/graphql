import DataLoader from 'dataloader';
   import type { DatabaseSync } from 'node:sqlite';
   import { findProjectsByIds } from './repositories/projects.js';

   type ProjectRow = {
     id: string;
     name: string;
   };

   export interface GraphQLContext {
     db: DatabaseSync;
     projectById: DataLoader<string, ProjectRow | null>;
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

     return { db, projectById };
   }