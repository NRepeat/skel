# The sandbox image: Deno plus sandbox.ts and nothing else. Run by sandbox-run.ts with no network,
# a read-only root, no capabilities and an unprivileged user, so a rogue snippet that escaped
# Deno's own permission checks would still be inside an empty container, not on the Mac.
FROM denoland/deno:2.9.8
WORKDIR /sandbox
COPY sandbox.ts .
RUN deno cache sandbox.ts
USER deno
