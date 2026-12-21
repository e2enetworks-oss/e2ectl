// container startup-script attach and detach.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { afterWrite, formatTirCommand, withDoneIds } from '../api.js';
import type { TirNotebookClient } from '../notebook/index.js';
import { requireIds, type AttachContext } from './attach.js';
import { usageError } from './checks.js';
import type {
  TirContainerStartupScriptAttachResult,
  TirContainerStartupScriptIdsOptions
} from './types.js';

export async function startupScriptAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerStartupScriptIdsOptions
): Promise<TirContainerStartupScriptAttachResult> {
  const ids = requireIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  const context = await load();
  try {
    await context.client.attachStartupScripts(context.ref.id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  const landed = await afterWrite(ids, () =>
    readStartupScriptIds(context.client, context.ref.id)
  );
  const done = ids.filter((scriptId) => landed.includes(scriptId));
  const missing = ids.filter((scriptId) => !done.includes(scriptId));
  if (missing.length > 0) {
    throw new CliError(
      `Startup scripts ${missing.join(', ')} are not in this project, so they were not attached to container ${context.ref.id}.${done.length > 0 ? ' The others were.' : ''}`,
      {
        code: 'TIR_NOT_FOUND',
        doneIds: done,
        exitCode: EXIT_CODES.general,
        suggestion: `Check the ids with \`${formatTirCommand('startup-script list')}\`.`
      }
    );
  }
  return {
    action: 'startup-script-attach',
    done_ids: done,
    container_id: context.ref.id,
    startup_script_ids: done
  };
}

export async function startupScriptDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerStartupScriptIdsOptions
): Promise<TirContainerStartupScriptAttachResult> {
  const ids = requireIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  const context = await load();
  const { id } = context.ref;
  // Only attached scripts can be detached, as in the console's list.
  const attached = await readStartupScriptIds(context.client, id);
  const missing = ids.filter((scriptId) => !attached.includes(scriptId));
  if (missing.length > 0) {
    throw usageError(
      `Startup scripts ${missing.join(', ')} are not attached to container ${id}.`,
      `Check the attached scripts with \`${formatTirCommand(`container get ${id}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Detach startup scripts ${ids.join(', ')} from container ${id}? They no longer run at start.`
    ))
  ) {
    return {
      action: 'startup-script-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      startup_script_ids: ids
    };
  }

  try {
    await context.client.detachStartupScripts(id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  const landed = await afterWrite(ids, () =>
    readStartupScriptIds(context.client, id)
  );
  const done = ids.filter((scriptId) => !landed.includes(scriptId));
  const stillAttached = ids.filter((scriptId) => landed.includes(scriptId));
  if (stillAttached.length > 0) {
    throw new CliError(
      `Startup scripts ${stillAttached.join(', ')} are still attached to container ${id}.${done.length > 0 ? ' The others were detached.' : ''}`,
      {
        code: 'TIR_WRITE_UNCERTAIN',
        doneIds: done,
        exitCode: EXIT_CODES.general,
        suggestion: `Check the attached scripts with \`${formatTirCommand(`container get ${id}`)}\`.`
      }
    );
  }
  return {
    action: 'startup-script-detach',
    cancelled: false,
    done_ids: done,
    container_id: id,
    startup_script_ids: done
  };
}

async function readStartupScriptIds(
  client: TirNotebookClient,
  id: number
): Promise<number[]> {
  const item = await client.getNotebook(id);
  return (item.init_scripts ?? []).map((script) => script.id);
}
