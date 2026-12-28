// container alert list, attach and detach.
import { AppError } from '../../core/errors.js';
import { formatTirCommand, rebuildError, withDoneIds } from '../api.js';
import { assertAlertsFor } from '../alert/index.js';
import { isRunning, requireIds, type AttachContext } from './attach.js';
import { containerError } from './checks.js';
import type {
  TirContainerAlertAttachResult,
  TirContainerAlertIdsOptions,
  TirContainerAlertItem,
  TirContainerAlertListResult
} from './types.js';

export async function alertList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirContainerAlertListResult> {
  const rows = await context.client.listAttachedAlerts(context.ref.id);
  return {
    action: 'alert-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerAlertItem => ({
      alert_id: row.alert?.id ?? 0,
      attachment_id: row.id,
      name: row.alert?.name ?? row.alert_name ?? ''
    }))
  };
}

export async function alertAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerAlertIdsOptions
): Promise<TirContainerAlertAttachResult> {
  const ids = requireIds(options.alertId, 'Alert ID', '--alert-id');
  const context = await load();
  const { id } = context.ref;
  await assertAlertsFor(
    'container',
    context.runtime.createTirAlertClient(context.credentials),
    ids
  );
  if (!isRunning(context.raw)) {
    throw containerError(
      'TIR_NOT_RUNNING',
      `Container ${id} must be running.`,
      `Start it with \`${formatTirCommand(`container start ${id} --wait`)}\`, then attach the alert.`
    );
  }

  const done: number[] = [];
  for (const alertId of ids) {
    try {
      await context.client.attachAlert(id, alertId);
    } catch (error: unknown) {
      throw explainAlertAttach(withDoneIds(error, done), id);
    }
    done.push(alertId);
  }
  return {
    action: 'alert-attach',
    done_ids: done,
    container_id: id,
    alert_ids: ids
  };
}

export async function alertDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerAlertIdsOptions
): Promise<TirContainerAlertAttachResult> {
  const ids = requireIds(options.alertId, 'Alert ID', '--alert-id');
  const context = await load();
  const { id } = context.ref;
  const attached = await context.client.listAttachedAlerts(id);
  const attachments = new Map(
    attached.map((row) => [row.alert?.id ?? 0, row.id])
  );
  const missing = ids.filter((alertId) => !attachments.has(alertId));
  if (missing.length > 0) {
    throw containerError(
      'TIR_NOT_FOUND',
      `Alert ${missing.join(', ')} is not attached to container ${id}.`,
      `Check \`${formatTirCommand(`container alert list ${id}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Detach alerts ${ids.join(', ')} from container ${id}?`
    ))
  ) {
    return {
      action: 'alert-detach',
      cancelled: true,
      done_ids: [],
      alert_ids: ids,
      container_id: id
    };
  }

  const done: number[] = [];
  for (const alertId of ids) {
    try {
      await context.client.detachAlert(id, attachments.get(alertId) ?? 0);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(alertId);
  }
  return {
    action: 'alert-detach',
    cancelled: false,
    done_ids: done,
    alert_ids: ids,
    container_id: id
  };
}

function explainAlertAttach(error: unknown, id: number): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 412 &&
    /running state/i.test(`${error.message} ${JSON.stringify(error.apiErrors)}`)
  ) {
    return rebuildError(error, {
      code: 'TIR_NOT_RUNNING',
      message: `Container ${id} must be running.`,
      suggestion: `Start it with \`${formatTirCommand(`container start ${id} --wait`)}\`, then attach the alert.`
    });
  }
  return error;
}
