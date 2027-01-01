# Move a workspace or generated files

Use the CLI from the same build, service account, mounts and environment as
Core. In Web, **Maintenance and backup** lets the owner preview a move and
verify a receipt after restart. Only the offline CLI switches configuration.
Keep the old directories and a separate [stopped backup](DEPLOYMENT.md#8-backup-and-restore).
Make sure that backup includes any custom output or workspace mounts.

## Choose a root and mode

- `workspace` is the file tool boundary. Review permissions, remembered
  approvals, enabled skills, scripts and references to absolute paths first.
  A derived `.thebe/outputs` follows this root.
- `output` is the generated file directory. Moving it writes a separate
  `outputDirectory` setting and leaves the original files in place.
- `copy` is the default. The CLI creates the destination if necessary,
  copies regular files and empty directories, and checks the relative
  names, sizes, SHA-256 digests and owner executable bits before switching.
  Enabled skills pointing inside the root are retargeted only after their
  saved versions match. Review any paths embedded in file contents separately.
- `empty` selects a new or empty destination. Disable any enabled skills
  pointing into the old root first. The original files stay where they are.
- `mount` keeps the path inside Core. Prepare a second persistent bind mount
  containing an independent copy of the same files. The CLI compares these
  directories while both are visible. The operator changes the host binding.

Core resolves nonempty `workspacePath` and `outputDirectory` in `config.json`
before `THEBE_WORKSPACE_DIR` and `THEBE_OUTPUT_DIR`. Relative settings resolve
under the configuration directory. Use an absolute destination with an
existing parent, accessible to the Core account. Keep both directories
separate from credentials, configuration, runtime and session storage. Avoid
links, nested mounts, special files and world-writable destinations. Checks
cover known credential names and locations. Inspect contents for secrets too.
The copy creates private files and directories. Archive ACLs, extended
attributes, timestamps and ownership separately if you need them.

## Preview, stop, apply

For Compose, run these commands from `deploy/`. First expose the new durable
location at a distinct container path such as `/new-workspace`. The root
filesystem is read-only. Leave the old mount accessible for rollback.
For a host installation use `thebe migrate` in place of the Compose invocation.

```sh
docker compose run --rm --no-deps thebe-core node /app/dist/cli.js migrate preview workspace /new-workspace --mode copy
```

Check both paths, mounts, permissions, file counts, free space and warnings.
Preview is read-only. Stop Core, any other Thebe processes and unrelated
writers, then complete the backup. Maintenance pause alone still allows
writes. The CLI acquires an exclusive guard and repeats the checks. Older
binaries and unrelated writers do not participate in the guard.

```sh
docker compose stop -t 15 &&
  docker compose run --rm --no-deps thebe-core node /app/dist/cli.js migrate apply workspace /new-workspace --mode copy --confirm
```

Save the returned `id`. The private `migrations/<id>/` under the configuration
directory holds the receipt and the original `config.before` if one existed.
Protect it like the live configuration. A failed copy can leave files at the
destination. Check them before choosing another empty destination. The CLI
never automatically cleans the source or destination.

For `mount`, now bind the staged host directory at the original container
path and retain the old binding details. The CLI leaves Compose files and
the runtime configuration untouched.

## Restart, verify, roll back

```sh
docker compose up -d --no-build && docker compose ps
```

Wait for a healthy Core. Check the receipt in Web. The live check requires
the service's effective paths to agree with the saved configuration and
the selected directory to match its recorded identity and content.
Additional regular files created after restart are allowed. Changed or
missing baseline files require investigation. The CLI checks disk only,
so its result always has `active: false`.

```sh
docker compose run --rm --no-deps thebe-core node /app/dist/cli.js migrate verify "$id"
```

For rollback, first save new work and stop all writers again. For `mount`,
restore the old binding first. Use the original environment. Rollback
checks the retained source and refuses to overwrite a configuration edited
since the switch. Investigate any mismatch using your stopped backup.

```sh
docker compose stop -t 15 &&
  docker compose run --rm --no-deps thebe-core node /app/dist/cli.js migrate rollback "$id" --confirm &&
  docker compose up -d --no-build
```

Confirm health and the original paths in Web. The new directory remains
available for manual reconciliation.
