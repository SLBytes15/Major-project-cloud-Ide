# Decisions

## Initial workspace increment

- Use npm workspaces and strict shared TypeScript configuration.
- Keep execution, collaboration, and LSP as separate services.
- Expose explicit feature gaps rather than providing insecure pseudo-implementations.
- Use MongoDB/Mongoose as the intended data store, but defer schema persistence until ownership and filesystem semantics are implemented.
- Use Nginx for local path routing. Add WebSocket affinity only when the corresponding replicated services exist.
