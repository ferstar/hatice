import { spawn } from 'node:child_process';

type SpawnLike = typeof spawn;

/**
 * Creates a custom spawn function for a configurable Codex binary.
 *
 * When `codexPath` is null, returns undefined so the caller
 * uses its default binary resolution.
 *
 * An optional `spawnImpl` parameter allows injecting a mock for testing.
 */
export function createSpawnFunction(
  codexPath: string | null,
  spawnImpl: SpawnLike = spawn,
): ((command: string, args: string[], options: Record<string, unknown>) => ReturnType<SpawnLike>) | undefined {
  if (!codexPath) return undefined;

  return (_command: string, args: string[], options: Record<string, unknown>) => {
    return spawnImpl(codexPath, args, options as any);
  };
}
