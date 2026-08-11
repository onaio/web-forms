FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json .npmrc turbo.json tsconfig.json tsconfig.vendor-types.json tsconfig.tools.json ./
COPY packages/ packages/

RUN npm ci

RUN npx turbo run build --filter=@getodk/xforms-engine \
    && npm run build:demo --workspace=@getodk/web-forms

FROM node:24-alpine

WORKDIR /app

COPY packages/web-forms/src/demo/server/ ./server/
RUN cd server && npm ci --omit=dev

COPY --from=build /app/packages/web-forms/dist-demo/ ./dist-demo/

EXPOSE 8005
ENV PORT=8005

CMD ["node", "server/index.mjs"]
