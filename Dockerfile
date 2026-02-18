FROM node:24-alpine AS build

WORKDIR /app

COPY package.json yarn.lock .yarnrc.yml tsconfig.json tsconfig.vendor-types.json tsconfig.tools.json ./
COPY packages/ packages/

RUN npm install -g corepack && corepack enable && corepack prepare yarn@4.11.0 --activate \
    && YARN_ENABLE_SCRIPTS=false yarn install --immutable \
    && node node_modules/esbuild/install.js

RUN yarn build:demo --filter=@getodk/web-forms

FROM node:24-alpine

WORKDIR /app

COPY packages/web-forms/src/demo/server/ ./server/
RUN cd server && npm install --omit=dev

COPY --from=build /app/packages/web-forms/dist-demo/ ./dist-demo/

EXPOSE 8005
ENV PORT=8005

CMD ["node", "server/index.mjs"]
