// VPC attach and detach for a VM. A running VM restarts, so these wait for the
// VM to come back on its new network.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  tirApiText,
  toTirStatus
} from '../api.js';
import {
  toTirNotebookItem,
  type TirNotebookApiItem,
  type TirNotebookItem
} from '../notebook/index.js';
import { getVpc } from '../vpc/index.js';
import { vmError } from './checks.js';
import type {
  TirVmRuntime,
  TirVmTask,
  TirVmVpcChangeCommandResult,
  TirVmVpcChangeOptions
} from './types.js';
import {
  pollInterval,
  readWaitTimeout,
  VM_VPC_WAIT_TIMEOUT,
  VPC_INTERVAL_MS
} from './wait.js';

export async function vpcAttach(
  load: () => Promise<TirVmTask>,
  options: TirVmVpcChangeOptions
): Promise<TirVmVpcChangeCommandResult> {
  const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
  const timeoutMs = readWaitTimeout(options, VM_VPC_WAIT_TIMEOUT);
  const context = await load();
  const id = context.ref.id;
  const vpc = await getVpc(
    context.runtime.createTirVpcClient(context.credentials),
    vpcId
  );
  if (context.raw.tir_vpc?.vpc_id === vpcId) {
    const item = toTirNotebookItem(context.raw);
    return {
      action: 'vpc-attach',
      cancelled: false,
      done_ids: [],
      private_ip: item.private_ip,
      status: item.vpc?.status ?? null,
      vm_id: id,
      vpc_ids: [vpcId],
      warnings: [`VM ${id} is already on VPC ${vpcId}.`]
    };
  }

  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      options.force,
      `Attach VPC ${vpcId} to VM ${id}? This restarts the VM.`
    ))
  ) {
    return {
      action: 'vpc-attach',
      cancelled: true,
      done_ids: [],
      private_ip: toTirNotebookItem(context.raw).private_ip,
      status: toTirNotebookItem(context.raw).vpc?.status ?? null,
      vm_id: id,
      vpc_ids: [vpcId]
    };
  }

  try {
    await context.runtime
      .createTirVpcClient(context.credentials)
      .attachResource(vpcId, {
        resource_id: id,
        resource_type: 'vm',
        ...(vpc.subnet_id === null ? {} : { subnet_id: vpc.subnet_id })
      });
  } catch (error: unknown) {
    throw explainVpcChangeError(
      error,
      vpcId,
      context.credentials.location,
      'attach'
    );
  }
  return await vpcResult(
    context.runtime,
    context,
    'vpc-attach',
    vpcId,
    true,
    timeoutMs,
    running ? ['This restarts the VM.'] : []
  );
}

export async function vpcDetach(
  load: () => Promise<TirVmTask>,
  options: TirVmVpcChangeOptions
): Promise<TirVmVpcChangeCommandResult> {
  const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
  const timeoutMs = readWaitTimeout(options, VM_VPC_WAIT_TIMEOUT);
  const context = await load();
  const id = context.ref.id;
  if (context.raw.tir_vpc?.vpc_id !== vpcId) {
    throw vmError(
      'TIR_VM_VPC_NOT_ATTACHED',
      `VM ${id} is not on VPC ${vpcId}.`,
      `Run \`${formatTirCommand(`vm get ${id}`)}\` to see its VPC.`
    );
  }

  const running = isRunning(context.raw);
  const confirmed = await context.confirm(
    options.force,
    `Detach VPC ${vpcId} from VM ${id}? The VM returns to the project's private network.${running ? ' This restarts the VM.' : ''}`
  );
  if (!confirmed) {
    const item = toTirNotebookItem(context.raw);
    return {
      action: 'vpc-detach',
      cancelled: true,
      done_ids: [],
      private_ip: item.private_ip,
      status: item.vpc?.status ?? null,
      vm_id: id,
      vpc_ids: [vpcId],
      ...(running ? { warnings: ['This restarts the VM.'] } : {})
    };
  }

  try {
    await context.runtime
      .createTirVpcClient(context.credentials)
      .detachResource(vpcId, { resource_id: id, resource_type: 'vm' });
  } catch (error: unknown) {
    throw explainVpcChangeError(
      error,
      vpcId,
      context.credentials.location,
      'detach'
    );
  }
  return await vpcResult(
    context.runtime,
    context,
    'vpc-detach',
    vpcId,
    false,
    timeoutMs,
    running ? ['This restarts the VM.'] : []
  );
}

async function vpcResult(
  runtime: TirVmRuntime,
  context: Pick<TirVmTask, 'client' | 'ref'>,
  action: 'vpc-attach' | 'vpc-detach',
  vpcId: number,
  attached: boolean,
  timeoutMs: number | undefined,
  warnings: string[]
): Promise<TirVmVpcChangeCommandResult> {
  const item = await afterWrite(vpcId, async () =>
    timeoutMs === undefined
      ? toTirNotebookItem(await context.client.getNotebook(context.ref.id))
      : await waitForVpc(
          runtime,
          context,
          attached,
          pollInterval(runtime, VPC_INTERVAL_MS),
          timeoutMs
        )
  );
  return {
    action,
    cancelled: false,
    done_ids: [vpcId],
    private_ip: item.private_ip,
    status: action === 'vpc-attach' ? (item.vpc?.status ?? null) : null,
    vm_id: context.ref.id,
    vpc_ids: [vpcId],
    ...(warnings.length === 0 ? {} : { warnings })
  };
}

async function waitForVpc(
  runtime: TirVmRuntime,
  context: Pick<TirVmTask, 'client' | 'ref'>,
  attached: boolean,
  intervalMs: number,
  timeoutMs: number
): Promise<TirNotebookItem> {
  const { id } = context.ref;
  const result = await waitForStatus({
    describe: (item: TirNotebookItem) =>
      item.vpc === null
        ? item.status
        : `${item.status}, VPC ${item.vpc.status}`,
    isDone: (item) =>
      attached
        ? item.status === 'ready' &&
          item.vpc?.status === 'attached' &&
          item.private_ip !== null
        : item.status === 'ready' &&
          item.vpc === null &&
          item.private_ip !== null,
    // An attachment settles only on reads and never fails, so a wait ends
    // by success or timeout.
    isFailed: () => false,
    label: `VM ${id}`,
    poll: { intervalMs, timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: async () => toTirNotebookItem(await context.client.getNotebook(id))
  });
  if (result === undefined) {
    throw new CliError(
      `VM ${id} is still ${attached ? 'attaching to' : 'detaching from'} its VPC.`,
      {
        code: 'TIR_WAIT_TIMEOUT',
        details: [`VM ID: ${id}`],
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`vm get ${id}`)}\` to see the VPC status.`
      }
    );
  }
  return result.value;
}

function isRunning(raw: TirNotebookApiItem): boolean {
  return toTirStatus(raw.status) === 'ready';
}

function explainVpcChangeError(
  error: unknown,
  vpcId: number,
  location: string | undefined,
  action: 'attach' | 'detach'
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const text = `${tirApiText(error)} ${error.message}`;
  if (error.httpStatus === 404) {
    return new CliError(
      `VPC ${vpcId} was not found in ${location ?? 'this location'}.`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand('vpc list')}\`.`
      }
    );
  }
  if (
    error.httpStatus === 412 &&
    /VPC is not available in this region/i.test(text)
  ) {
    return new CliError(
      `Private networks are not offered in ${location ?? 'this location'}.`,
      {
        cause: error,
        code: 'TIR_VM_VPC_UNAVAILABLE',
        exitCode: EXIT_CODES.general,
        suggestion: 'Use Delhi, Chennai or Chennai3.'
      }
    );
  }
  if (
    error.httpStatus === 400 &&
    /resource and the VPC must be in the same region/i.test(text)
  ) {
    return explainVpcChangeError(
      new AppError(
        `VPC ${vpcId} was not found in ${location ?? 'this location'}.`,
        {
          cause: error,
          code: 'TIR_NOT_FOUND',
          httpStatus: 404
        }
      ),
      vpcId,
      location,
      action
    );
  }
  if (
    error.httpStatus === 400 &&
    /not attached to this VPC/i.test(text) &&
    action === 'detach'
  ) {
    return new CliError(`VM is not on VPC ${vpcId}.`, {
      cause: error,
      code: 'TIR_VM_VPC_NOT_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('vm get <vmId>')}\` to see its VPC.`
    });
  }
  return error;
}
