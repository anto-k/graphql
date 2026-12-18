import { readFileSync } from 'node:fs';
import { ApolloServer } from '@apollo/server';
import { depthLimit } from '@graphile/depth-limit';
import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled';
import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { resolvers } from './resolvers.js';
import type { DatabaseSync } from 'node:sqlite';
import type { GraphQLContext } from './context.js';

export function createServer(db: DatabaseSync) {
  const development = process.env.NODE_ENV !== 'production';
  const typeDefs = readFileSync(new URL('./schema.graphql', import.meta.url), 'utf8');

  return new ApolloServer<GraphQLContext>({
    typeDefs,
    resolvers,
    validationRules: [depthLimit({ maxDepth: 4 })],
    introspection: development,
    plugins: [
      {
        async serverWillStart() {
          return {
            async serverWillStop() {
              db.close();
            },
          };
        },
      },
      development
        ? ApolloServerPluginLandingPageLocalDefault({ embed: true })
        : ApolloServerPluginLandingPageDisabled(),
    ],
  });
}
