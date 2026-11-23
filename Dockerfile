# Salesforce MCP server — hosted (Streamable HTTP) image, e.g. for Choreo.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    SF_TRANSPORT=http \
    PORT=8080
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Choreo requires a non-root user with a UID between 10000 and 20000.
RUN addgroup -g 10014 choreo && adduser -D -H -u 10014 -G choreo choreouser
USER 10014
EXPOSE 8080
CMD ["node", "dist/index.js"]
