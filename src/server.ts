import { startStandaloneServer } from '@apollo/server/standalone';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
 import { createContext } from './context.js';

const db = createDatabase(process.env.DATABASE_PATH);
const server = createServer(db);
const { url } = await startStandaloneServer(server, {
   context: async () => createContext(db),
  listen: { port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' },
});

console.log(`GraphQL API ready at ${new URL('/graphql', url).href}`);
