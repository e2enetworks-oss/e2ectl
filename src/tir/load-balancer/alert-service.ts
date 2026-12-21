// Alerts attached to a load balancer.
import { normalizeIdList } from '../../core/normalize.js';
import { toTirStatus, withDoneIds } from '../api.js';
import {
  assertBeenReady,
  assertWritable,
  confirm,
  errorContext,
  read,
  readBalancer
} from './balancer.js';
import { cmd, explainError, lbError } from './errors.js';
import { toAlertItem } from './mappers.js';
import type {
  TirLoadBalancerAlertChangeCommandResult,
  TirLoadBalancerAlertListCommandResult,
  TirLoadBalancerAlertOptions,
  TirLoadBalancerContextOptions,
  TirLoadBalancerRuntime
} from './types.js';

export class TirLoadBalancerAlertService {
  constructor(private readonly runtime: TirLoadBalancerRuntime) {}

  // The alert routes do not check the project themselves, so every alert
  // command reads the load balancer first.
  async alertList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerAlertListCommandResult> {
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
    const rows = await read(
      () => balancer.client.listAlerts(balancer.id),
      errorContext(balancer, balancer.id)
    );
    return {
      action: 'alert-list',
      items: rows.map(toAlertItem),
      load_balancer_id: balancer.id
    };
  }

  async alertAttach(
    loadBalancerId: string,
    options: TirLoadBalancerAlertOptions
  ): Promise<TirLoadBalancerAlertChangeCommandResult> {
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
    assertWritable(balancer);
    const status = toTirStatus(balancer.raw.status);
    if (status !== 'running') {
      throw lbError(
        'TIR_NOT_RUNNING',
        `Load balancer ${balancer.id} is ${status}. Alerts can be attached once it is running.`,
        `Check it with ${cmd(`get ${balancer.id}`)}.`
      );
    }
    const context = errorContext(balancer, balancer.id);
    const attached = await read(
      () => balancer.client.listAlerts(balancer.id),
      context
    );
    const already = ids.find((alertId) =>
      attached.some((row) => row.alert?.id === alertId)
    );
    if (already !== undefined) {
      throw lbError(
        'TIR_LOAD_BALANCER_ALERT_MISMATCH',
        `Alert ${already} is already attached to load balancer ${balancer.id}.`,
        `Run ${cmd(`alert list ${balancer.id}`)}.`
      );
    }
    const done: number[] = [];
    for (const alertId of ids) {
      try {
        await balancer.client.attachAlert(balancer.id, alertId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, context), done);
      }
      done.push(alertId);
    }
    return {
      action: 'alert-attach',
      alert_ids: ids,
      done_ids: done,
      load_balancer_id: balancer.id
    };
  }

  async alertDetach(
    loadBalancerId: string,
    options: TirLoadBalancerAlertOptions
  ): Promise<TirLoadBalancerAlertChangeCommandResult> {
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const context = errorContext(balancer, balancer.id);
    const attachments = await read(
      () => balancer.client.listAlerts(balancer.id),
      context
    );
    // Detach takes the attachment, not the alert.
    const attachmentIds = ids.map((alertId) => {
      const attachment = attachments.find((row) => row.alert?.id === alertId);
      if (attachment === undefined) {
        throw lbError(
          'TIR_NOT_FOUND',
          `Alert ${alertId} is not attached to load balancer ${balancer.id}.`,
          `Run ${cmd(`alert list ${balancer.id}`)}.`
        );
      }
      return attachment.id;
    });
    const result = {
      action: 'alert-detach' as const,
      alert_ids: ids,
      load_balancer_id: balancer.id
    };
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `Detach alert(s) ${ids.join(', ')} from load balancer ${balancer.id}? The alerts are kept. Continue?`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    const done: number[] = [];
    for (const [index, attachmentId] of attachmentIds.entries()) {
      try {
        await balancer.client.detachAlert(balancer.id, attachmentId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, context), done);
      }
      done.push(ids[index] ?? attachmentId);
    }
    return { ...result, cancelled: false, done_ids: done };
  }
}
