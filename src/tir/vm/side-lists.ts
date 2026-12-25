// The storage and alerts attached to a VM, as list rows.
import { assertPfsLocation } from '../pfs/index.js';
import type { TirVmSideListCommandResult, TirVmTask } from './types.js';

type SideReader = Pick<TirVmTask, 'client' | 'credentials' | 'ref'>;

export async function datasetList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  const rows = await vm.client.listMountedDatasets(vm.ref.id);
  return {
    action: 'dataset-list',
    items: rows.map((row) => {
      const block = row.volume_mode?.toLowerCase() === 'block';
      return {
        disk_serial: block ? `tirds-${row.id}` : null,
        id: row.id,
        mount_path: block ? null : `/datasets/${row.name}`,
        name: row.name
      };
    }),
    vm_id: vm.ref.id
  };
}

export async function sfsList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  const rows = await vm.client.listMountedSfs(vm.ref.id);
  return {
    action: 'sfs-list',
    items: rows.map((row) => ({
      id: row.id,
      mount_path: row.sfs_path ?? null,
      name: row.name
    })),
    vm_id: vm.ref.id
  };
}

export async function pfsList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  assertPfsLocation(vm.credentials.location);
  const rows = await vm.client.listMountedPfs(vm.ref.id);
  return {
    action: 'pfs-list',
    items: rows.map((row) => ({
      id: row.id,
      mount_path: row.pfs_path ?? null,
      name: row.name,
      read_only: row.read_only === true
    })),
    vm_id: vm.ref.id
  };
}

export async function alertList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  const rows = await vm.client.listAttachedAlerts(vm.ref.id);
  return {
    action: 'alert-list',
    items: rows.map((row) => ({
      alert_id: row.alert?.id ?? 0,
      attachment_id: row.id,
      name: row.alert?.name ?? row.alert_name ?? ''
    })),
    vm_id: vm.ref.id
  };
}
