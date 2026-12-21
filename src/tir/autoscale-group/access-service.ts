// The access commands: the SSH keys, security groups, VPC and alerts on a
// group.
import { AppError } from '../../core/errors.js';
import { normalizeIdList, normalizePositiveId } from '../../core/normalize.js';
import { waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  asUpstreamFailure,
  formatTirCommand,
  rebuildError,
  tirWaitTimeoutError,
  withDoneIds
} from '../api.js';
import { resolveSshKeys } from '../ssh-key/index.js';
import { AUTOSCALE_GROUP_UPSTREAM_PATTERNS } from './client.js';
import {
  AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT,
  NOUN,
  PRODUCT,
  SLOW_INTERVAL_MS
} from './constants.js';
import {
  assertStatus,
  confirm,
  loadContext,
  loadGroup,
  pollInterval,
  type GroupContext
} from './context.js';
import { vpcFields } from './create.js';
import {
  explainError,
  explainForbidden,
  groupError,
  launchFailure,
  read,
  uncertainWrite,
  usageError
} from './errors.js';
import {
  describeStatus,
  toAlertItem,
  toAutoscaleGroupItem,
  toSecurityGroupItem,
  toSshKeyItem,
  toVpcItem
} from './mappers.js';
import { normalizeGroupId, readTimeout } from './settings.js';
import type {
  TirAutoscaleGroupAlertChangeCommandResult,
  TirAutoscaleGroupAlertListCommandResult,
  TirAutoscaleGroupAlertOptions,
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupContextOptions,
  TirAutoscaleGroupItem,
  TirAutoscaleGroupRuntime,
  TirAutoscaleGroupSecurityGroupChangeCommandResult,
  TirAutoscaleGroupSecurityGroupListCommandResult,
  TirAutoscaleGroupSecurityGroupOptions,
  TirAutoscaleGroupSshKeyChangeCommandResult,
  TirAutoscaleGroupSshKeyListCommandResult,
  TirAutoscaleGroupSshKeyOptions,
  TirAutoscaleGroupVpcChangeCommandResult,
  TirAutoscaleGroupVpcGetCommandResult,
  TirAutoscaleGroupVpcOptions
} from './types.js';

const MAX_SECURITY_GROUPS = 5;

export class TirAutoscaleGroupAccessService {
  constructor(private readonly runtime: TirAutoscaleGroupRuntime) {}

  async sshKeyList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupSshKeyListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await loadContext(this.runtime, options);
    const keys = await read(() => client.getSshKeys(id), { id });
    return {
      action: 'ssh-key-list',
      autoscale_group_id: id,
      items: keys.map(toSshKeyItem)
    };
  }

  async sshKeyAttach(
    groupId: string,
    options: TirAutoscaleGroupSshKeyOptions
  ): Promise<TirAutoscaleGroupSshKeyChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
    const group = await loadGroup(this.runtime, String(id), options);
    assertSshStatus(group);
    const attached = new Set(group.item.ssh_key_ids);
    const toAdd = ids.filter((keyId) => !attached.has(keyId));
    const result = {
      action: 'ssh-key-attach' as const,
      autoscale_group_id: id,
      ssh_key_ids: ids
    };
    if (toAdd.length === 0) {
      return {
        ...result,
        done_ids: [],
        warnings: [`SSH keys ${ids.join(', ')} are already on ${NOUN} ${id}.`]
      };
    }
    const groups = await read(() => group.client.listSecurityGroups(id), {
      id
    });
    if (groups.length === 0) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SSH',
        `${NOUN} ${id} has no security group, so SSH keys cannot be added.`,
        `Attach one first: \`${formatTirCommand(`${PRODUCT} security-group attach ${id} --security-group-id <id>`)}\`.`
      );
    }
    const keys = await resolveSshKeys(
      this.runtime.createTirSshKeyClient(group.credentials),
      toAdd
    );
    try {
      await group.client.updateSshKeys(id, {
        ssh_keys_to_add: keys.map((key) => key.text)
      });
    } catch (error: unknown) {
      throw withDoneIds(sshError(error, id), []);
    }
    return { ...result, done_ids: toAdd };
  }

  async sshKeyDetach(
    groupId: string,
    options: TirAutoscaleGroupSshKeyOptions
  ): Promise<TirAutoscaleGroupSshKeyChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
    const group = await loadGroup(this.runtime, String(id), options);
    assertSshStatus(group);
    const attached = new Set(group.item.ssh_key_ids);
    const toRemove = ids.filter((keyId) => attached.has(keyId));
    const result = {
      action: 'ssh-key-detach' as const,
      autoscale_group_id: id,
      ssh_key_ids: ids
    };
    if (toRemove.length === 0) {
      return {
        ...result,
        cancelled: false,
        done_ids: [],
        warnings: [`SSH keys ${ids.join(', ')} are not on ${NOUN} ${id}.`]
      };
    }
    const keys = await resolveSshKeys(
      this.runtime.createTirSshKeyClient(group.credentials),
      toRemove
    );
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `Remove SSH key(s) ${toRemove.join(', ')} from "${group.raw.name}"? You may lose access.`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    try {
      await group.client.updateSshKeys(id, {
        ssh_keys_to_remove: keys.map((key) => key.text)
      });
    } catch (error: unknown) {
      throw withDoneIds(sshError(error, id), []);
    }
    return { ...result, cancelled: false, done_ids: toRemove };
  }

  async securityGroupList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupSecurityGroupListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await loadContext(this.runtime, options);
    const rows = await read(() => client.listSecurityGroups(id), { id });
    return {
      action: 'security-group-list',
      autoscale_group_id: id,
      items: rows.map(toSecurityGroupItem)
    };
  }

  async securityGroupAttach(
    groupId: string,
    options: TirAutoscaleGroupSecurityGroupOptions
  ): Promise<TirAutoscaleGroupSecurityGroupChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = securityGroupIds(options.securityGroupId);
    const { client } = await loadContext(this.runtime, options);
    const attached = new Set(
      (await read(() => client.listSecurityGroups(id), { id })).map(
        (group) => group.id
      )
    );
    const done: number[] = [];
    for (const securityGroupId of ids.filter((sg) => !attached.has(sg))) {
      try {
        await client.attachSecurityGroup(id, securityGroupId);
      } catch (error: unknown) {
        throw withDoneIds(
          explainError(error, { id, operation: 'security-group' }),
          done
        );
      }
      done.push(securityGroupId);
    }
    return {
      action: 'security-group-attach',
      autoscale_group_id: id,
      done_ids: done,
      security_group_ids: ids
    };
  }

  async securityGroupDetach(
    groupId: string,
    options: TirAutoscaleGroupSecurityGroupOptions
  ): Promise<TirAutoscaleGroupSecurityGroupChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = securityGroupIds(options.securityGroupId);
    const group = await loadGroup(this.runtime, String(id), options);
    const result = {
      action: 'security-group-detach' as const,
      autoscale_group_id: id,
      security_group_ids: ids
    };
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `Detach security group(s) ${ids.join(', ')} from "${group.raw.name}"?`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    const done: number[] = [];
    for (const securityGroupId of ids) {
      try {
        await group.client.detachSecurityGroup(id, securityGroupId);
      } catch (error: unknown) {
        throw withDoneIds(
          explainError(error, { id, operation: 'security-group' }),
          done
        );
      }
      done.push(securityGroupId);
    }
    return { ...result, cancelled: false, done_ids: done };
  }

  async vpcGet(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupVpcGetCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await loadContext(this.runtime, options);
    const raw = await read(() => client.getVpc(id), { id });
    return { action: 'vpc-get', autoscale_group_id: id, item: toVpcItem(raw) };
  }

  async vpcAttach(
    groupId: string,
    options: TirAutoscaleGroupVpcOptions
  ): Promise<TirAutoscaleGroupVpcChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT);
    const group = await loadGroup(this.runtime, String(id), options);
    const result = {
      action: 'vpc-attach' as const,
      autoscale_group_id: id,
      vpc_ids: [vpcId]
    };
    if (group.item.vpc_id === vpcId) {
      return {
        ...result,
        done_ids: [],
        vpc: toVpcItem(await read(() => group.client.getVpc(id), { id })),
        waited: false,
        warnings: [`${NOUN} ${id} is already on VPC ${vpcId}.`]
      };
    }
    assertStatus(group, ['running', 'stopped'], 'moved to another VPC');
    const fields = await vpcFields(
      this.runtime,
      group.credentials,
      vpcId,
      peakOf(group.raw)
    );
    const running = group.item.status === 'running';
    if (
      running &&
      !(await confirm(
        this.runtime,
        options.force,
        `This moves "${group.raw.name}" to VPC ${vpcId} and restarts every VM in it. Continue?`
      ))
    ) {
      return {
        ...result,
        cancelled: true,
        done_ids: [],
        vpc: null,
        waited: false
      };
    }
    await this.changeVpc(group, vpcId, 'attach', fields.subnet_id ?? null);
    return {
      ...result,
      ...(await this.afterVpcChange(group, vpcId, vpcId, running, timeoutMs)),
      cancelled: false,
      done_ids: [vpcId]
    };
  }

  async vpcDetach(
    groupId: string,
    options: TirAutoscaleGroupVpcOptions
  ): Promise<TirAutoscaleGroupVpcChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT);
    const group = await loadGroup(this.runtime, String(id), options);
    if (group.item.vpc_id !== vpcId) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_VPC',
        `${NOUN} ${id} is not on VPC ${vpcId}.`,
        `Check with \`${formatTirCommand(`${PRODUCT} vpc get ${id}`)}\`.`
      );
    }
    assertStatus(group, ['running', 'stopped'], 'moved to another VPC');
    const result = {
      action: 'vpc-detach' as const,
      autoscale_group_id: id,
      vpc_ids: [vpcId]
    };
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `This detaches "${group.raw.name}" from VPC ${vpcId}, moves it to the project's default network and restarts every VM in it. Continue?`
      ))
    ) {
      return {
        ...result,
        cancelled: true,
        done_ids: [],
        vpc: null,
        waited: false
      };
    }
    await this.changeVpc(group, vpcId, 'detach', null);
    const running = group.item.status === 'running';
    return {
      ...result,
      ...(await this.afterVpcChange(group, vpcId, null, running, timeoutMs)),
      cancelled: false,
      done_ids: [vpcId]
    };
  }

  async alertList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupAlertListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await loadContext(this.runtime, options);
    const rows = await read(() => client.listAlerts(id), { id });
    return {
      action: 'alert-list',
      autoscale_group_id: id,
      items: rows.map(toAlertItem)
    };
  }

  async alertAttach(
    groupId: string,
    options: TirAutoscaleGroupAlertOptions
  ): Promise<TirAutoscaleGroupAlertChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const group = await loadGroup(this.runtime, String(id), options);
    assertStatus(group, ['running'], 'given alerts');
    const attached = new Set(
      (await read(() => group.client.listAlerts(id), { id })).map(
        (row) => row.alert?.id
      )
    );
    const done: number[] = [];
    for (const alertId of ids.filter((alert) => !attached.has(alert))) {
      try {
        await group.client.attachAlert(id, alertId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, { id }), done);
      }
      done.push(alertId);
    }
    return {
      action: 'alert-attach',
      alert_ids: ids,
      autoscale_group_id: id,
      done_ids: done
    };
  }

  async alertDetach(
    groupId: string,
    options: TirAutoscaleGroupAlertOptions
  ): Promise<TirAutoscaleGroupAlertChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const group = await loadGroup(this.runtime, String(id), options);
    const attachments = await read(() => group.client.listAlerts(id), { id });
    // Detach takes the attachment, not the alert rule.
    const attachmentIds = ids.map((alertId) => {
      const attachment = attachments.find((row) => row.alert?.id === alertId);
      if (attachment === undefined) {
        throw groupError(
          'TIR_NOT_FOUND',
          `Alert ${alertId} is not attached to ${NOUN} ${id}.`,
          `Run \`${formatTirCommand(`${PRODUCT} alert list ${id}`)}\`.`
        );
      }
      return attachment.id;
    });
    const result = {
      action: 'alert-detach' as const,
      alert_ids: ids,
      autoscale_group_id: id
    };
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `Detach alert(s) ${ids.join(', ')} from "${group.raw.name}"?`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    const done: number[] = [];
    for (const [index, attachmentId] of attachmentIds.entries()) {
      try {
        await group.client.detachAlert(id, attachmentId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, { id }), done);
      }
      done.push(ids[index] ?? attachmentId);
    }
    return { ...result, cancelled: false, done_ids: done };
  }

  private async changeVpc(
    group: GroupContext,
    vpcId: number,
    side: 'attach' | 'detach',
    subnetId: number | null
  ): Promise<void> {
    const client = this.runtime.createTirVpcClient(group.credentials);
    const body = {
      resource_id: group.id,
      resource_type: 'autoscale_group',
      ...(subnetId === null ? {} : { subnet_id: subnetId })
    };
    try {
      await (side === 'attach'
        ? client.attachResource(vpcId, body)
        : client.detachResource(vpcId, body));
    } catch (error: unknown) {
      const mapped = explainForbidden(
        asUpstreamFailure(error, 'POST', AUTOSCALE_GROUP_UPSTREAM_PATTERNS),
        'Your role cannot change VPCs in this project.',
        `Ask a project Owner or Admin for VPC access, or check with \`${formatTirCommand('vpc list')}\`.`
      );
      // A refusal moved nothing; a temporary failure may have moved the pool.
      throw uncertainWrite(
        withDoneIds(explainError(mapped, { id: group.id }), []),
        vpcId
      );
    }
  }

  private async afterVpcChange(
    group: GroupContext,
    changedVpcId: number,
    vpcId: number | null,
    running: boolean,
    timeoutMs: number | undefined
  ): Promise<{
    vpc: TirAutoscaleGroupVpcChangeCommandResult['vpc'];
    waited: boolean;
    warnings: string[];
  }> {
    const { client, id } = group;
    return await afterWrite(changedVpcId, async () => {
      if (timeoutMs !== undefined) {
        const result = await waitForStatus<TirAutoscaleGroupItem>({
          describe: describeStatus,
          isDone: (item) =>
            item.vpc_id === vpcId && (!running || item.status === 'running'),
          isFailed: (item) => item.status === 'failed',
          label: `${NOUN} ${id}`,
          poll: {
            intervalMs: pollInterval(this.runtime, SLOW_INTERVAL_MS),
            timeoutMs
          },
          progress: (line) => {
            this.runtime.stderr.write(line);
          },
          read: async () => toAutoscaleGroupItem(await client.getGroup(id))
        });
        if (result === undefined) {
          throw tirWaitTimeoutError({ id, noun: NOUN, product: PRODUCT });
        }
        if (result.failed) {
          throw launchFailure(result.value);
        }
      }
      return {
        vpc: toVpcItem(await client.getVpc(id)),
        waited: timeoutMs !== undefined,
        warnings: running ? ['Every VM in the group restarts.'] : []
      };
    });
  }
}

function assertSshStatus(group: GroupContext): void {
  assertStatus(group, ['running', 'stopped'], 'given SSH key changes');
}

function securityGroupIds(values: string[]): number[] {
  const ids = normalizeIdList(
    values,
    'Security group ID',
    '--security-group-id'
  );
  if (ids.length > MAX_SECURITY_GROUPS) {
    throw usageError(
      `Pass at most ${MAX_SECURITY_GROUPS} security groups at a time.`,
      'Run the command again for the rest.'
    );
  }
  return ids;
}

function sshError(error: unknown, id: number): unknown {
  const mapped = explainError(error, { id });
  return mapped instanceof AppError && mapped.code === 'TIR_WRITE_UNCERTAIN'
    ? rebuildError(mapped, {
        code: mapped.code,
        suggestion: `The previous keys are kept when the push fails. Check \`${formatTirCommand(`${PRODUCT} ssh-key list ${id}`)}\` before trying again.`
      })
    : mapped;
}

// The highest VM count the group can reach: the band and every schedule.
function peakOf(raw: TirAutoscaleGroupApiItem): number {
  return Math.max(
    raw.max_replicas,
    raw.base_max_replicas ?? 0,
    ...(raw.scheduled_policies ?? []).map(
      (schedule) => schedule.target_max_replicas
    )
  );
}
