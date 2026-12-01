FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY . .
RUN npm install \
    && npm run build --workspace=@cloud-ide/shared \
    && npm run build --workspace=@cloud-ide/frontend

FROM nginx:1.27-alpine
COPY --from=build /workspace/apps/frontend/dist /usr/share/nginx/html
EXPOSE 80
