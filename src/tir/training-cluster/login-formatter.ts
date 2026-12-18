import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { tcCommand } from './errors.js';
import type {
  TirLoginCommandResult,
  TirLoginDeleteResult,
  TirLoginGroupItem,
  TirLoginItem,
  TirLoginLinkResult,
  TirLoginSwitchResult,
  TirLoginUserItem,
  TirLoginUserListResult
} from './login-types.js';
import { statusLabel } from './normalizers.js';

export function renderLoginResult(
  result: TirLoginCommandResult,
  json: boolean
): string {
  return json
    ? `${stableStringify(result as unknown as JsonValue)}\n`
    : renderHuman(result);
}

// The stderr note for an on or off that was already so.
export function loginNoChangeNote(
  result: TirLoginCommandResult
): string | undefined {
  return 'changed' in result && !result.changed && !result.cancelled
    ? `Login User Management is already ${result.item.enabled ? 'on' : 'off'} for training cluster ${result.training_cluster_id}; nothing changed.`
    : undefined;
}

function renderHuman(result: TirLoginCommandResult): string {
  if ('cancelled' in result && result.cancelled) {
    return 'Cancelled; nothing changed.\n';
  }

  const id = result.training_cluster_id;
  switch (result.action) {
    case 'login-get':
      return renderLogin(result.item, id);
    case 'login-enable':
    case 'login-disable':
      return renderSwitch(result);
    case 'login-user-list':
      return renderUserList(result);
    case 'login-user-create':
      return renderCreatedUser(result.items[0]!);
    case 'login-group-list':
      return result.items.length === 0
        ? `No login groups. Create one with ${tcCommand(`login group create ${id}`)}.\n`
        : renderGroups(result.items);
    case 'login-group-create':
      return renderCreatedGroup(result.items[0]!, id);
    case 'login-user-delete':
    case 'login-group-delete':
      return renderDelete(result);
    default:
      return renderLink(result);
  }
}

function renderUserList(result: TirLoginUserListResult): string {
  const { group_id: groupId, items, training_cluster_id: id } = result;
  if (items.length > 0) {
    return renderUsers(items);
  }
  return groupId === undefined
    ? `No login users. Create one with ${tcCommand(`login user create ${id}`)}.\n`
    : `No users in login group ${groupId}. Add one with ${tcCommand(`login member attach ${id} --group-id ${groupId} --user-id <id>`)}.\n`;
}

function renderLogin(item: TirLoginItem, id: number): string {
  if (!item.enabled) {
    return `Login User Management is off on training cluster ${id}. Turn it on with ${tcCommand(`login enable ${id} --sfs-id <sfs-id>`)}.\n`;
  }
  const table = buildTable();
  for (const row of [
    ['Status', statusLabel(item.status)],
    ['Home directories', item.home_directory ?? '']
  ]) {
    table.push(row);
  }
  return `${table.toString()}\n`;
}

function renderSwitch(result: TirLoginSwitchResult): string {
  const id = result.training_cluster_id;
  if (!result.changed) {
    return renderLogin(result.item, id);
  }
  if (result.action === 'login-disable') {
    return `Login User Management is off on training cluster ${id}.\n`;
  }
  return result.item.status === 'enabled'
    ? `Login User Management is on for training cluster ${id}. Next, create a user with ${tcCommand(`login user create ${id}`)}.\n`
    : `Setting up Login User Management on training cluster ${id}; it takes a few minutes. Check it with ${tcCommand(`login get ${id}`)}.\n`;
}

function renderCreatedUser(item: TirLoginUserItem): string {
  const hints = [
    ...(item.ssh_keys.length === 0
      ? [
          'It has no SSH key, and a first key cannot be added later. To log in, create another user with --ssh-key-id.'
        ]
      : []),
    'It can log in to a cluster once a group it is in has access.'
  ];
  return `Created login user ${item.name} (${item.id}). ${hints.join(' ')}\n`;
}

function renderCreatedGroup(item: TirLoginGroupItem, id: number): string {
  const next = item.has_access
    ? `Its users can log in to training cluster ${id}.`
    : `Give it access with ${tcCommand(`login group attach ${id} --group-id ${item.id}`)}.`;
  return `Created login group ${item.name} (${item.id}). ${next}\n`;
}

function renderDelete(result: TirLoginDeleteResult): string {
  const noun = result.action === 'login-user-delete' ? 'user' : 'group';
  return `Deleted login ${noun} ${result.name} (${result.id}).\n`;
}

function renderUsers(items: TirLoginUserItem[]): string {
  const table = buildTable({
    head: ['ID', 'Login Name', 'Created By', 'UID', 'GID', 'SSH Keys']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.created_by ?? '',
      String(item.uid ?? ''),
      String(item.gid ?? ''),
      item.ssh_keys.map((key) => `${key.name} (${key.id})`).join('\n')
    ]);
  }
  return `${table.toString()}\n`;
}

function renderGroups(items: TirLoginGroupItem[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'GID', 'Users', 'Cluster Access', 'Created By']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      String(item.gid ?? ''),
      item.users.map((user) => `${user.name} (${user.id})`).join('\n'),
      item.has_access ? 'Allowed' : '',
      item.created_by ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

const LINK_NOUNS = {
  'login-group': 'login group',
  'login-member': 'login user',
  'login-ssh-key': 'SSH key'
};

// "already ... <target>", for an id that needed nothing.
const LINK_STATES = {
  'login-group': 'attached to',
  'login-member': 'in',
  'login-ssh-key': 'attached to'
};

function renderLink(result: TirLoginLinkResult): string {
  const attaching = result.action.endsWith('-attach');
  const kind = result.action.replace(
    /-(?:at|de)tach$/,
    ''
  ) as keyof typeof LINK_NOUNS;
  const noun = LINK_NOUNS[kind];
  const target =
    result.target === undefined
      ? `training cluster ${result.training_cluster_id}`
      : `${kind === 'login-member' ? 'group' : 'login user'} ${result.target.name} (${result.target.id})`;
  const named = (ids: number[]) =>
    `${noun}${ids.length === 1 ? '' : 's'} ${ids.join(', ')}`;
  const { done_ids: done, skipped_ids: skipped } = result;
  const lines = [
    ...(done.length === 0
      ? []
      : [
          `${attaching ? 'Attached' : 'Detached'} ${named(done)} ${attaching ? 'to' : 'from'} ${target}.`
        ]),
    ...(skipped.length === 0
      ? []
      : [
          `${named(skipped).replace(/^l/, 'L')} ${skipped.length === 1 ? 'is' : 'are'} ${attaching ? 'already' : 'not'} ${LINK_STATES[kind]} ${target}; nothing to do.`
        ])
  ];
  return `${lines.join('\n')}\n`;
}
