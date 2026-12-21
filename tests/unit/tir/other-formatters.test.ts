import { renderTirAlertResult } from '../../../src/tir/alert/formatter.js';
import type {
  TirAlertCommandResult,
  TirAlertGroupItem,
  TirAlertItem
} from '../../../src/tir/alert/types.js';
import { renderTirRegistryResult } from '../../../src/tir/registry/formatter.js';
import type { TirRegistryCommandResult } from '../../../src/tir/registry/types.js';
import { renderTirVpcResult } from '../../../src/tir/vpc/formatter.js';
import type {
  TirVpcCommandResult,
  TirVpcItem
} from '../../../src/tir/vpc/types.js';

function vpc(overrides: Partial<TirVpcItem> = {}): TirVpcItem {
  return {
    assignable_ips: 250,
    attached_resources: 0,
    available_ips: 200,
    cidr: '10.20.0.0/16',
    created_at: '2026-12-01T10:00:00Z',
    id: 55,
    location: 'Delhi',
    name: 'prod-vpc',
    network_mask: '255.255.0.0',
    status: 'Active',
    ...overrides
  };
}

describe('tir vpc formatter', () => {
  it('serialises for --json', () => {
    const result = { action: 'list', items: [vpc()] } as TirVpcCommandResult;
    expect(JSON.parse(renderTirVpcResult(result, true))).toEqual(result);
  });

  it('names an empty list and prints rows', () => {
    expect(renderTirVpcResult({ action: 'list', items: [] }, false)).toContain(
      'No VPCs'
    );
    expect(
      renderTirVpcResult(
        {
          action: 'list',
          items: [vpc(), vpc({ available_ips: null, created_at: null })]
        },
        false
      )
    ).toContain('prod-vpc');
  });

  it('prints a VPC and its placeholders', () => {
    const text = renderTirVpcResult({ action: 'get', item: vpc() }, false);
    expect(text).toContain('Network mask: 255.255.0.0');
    expect(
      renderTirVpcResult(
        {
          action: 'get',
          item: vpc({
            assignable_ips: null,
            available_ips: null,
            created_at: null,
            location: null,
            network_mask: null
          })
        },
        false
      )
    ).toContain('VPC 55 (prod-vpc)');
  });

  it('prints create, update and delete states', () => {
    expect(
      renderTirVpcResult(
        { action: 'create', items: [undefined as never], waited: false },
        false
      )
    ).toContain('Creation cancelled');
    expect(
      renderTirVpcResult(
        { action: 'create', items: [vpc()], waited: false },
        false
      )
    ).toContain('is being created');
    expect(
      renderTirVpcResult(
        { action: 'create', items: [vpc()], waited: true },
        false
      )
    ).toContain('VPC 55 (prod-vpc)');
    expect(
      renderTirVpcResult(
        {
          action: 'update',
          changed: true,
          item: vpc({ name: 'new' }),
          vpc_id: 55,
          waited: false
        },
        false
      )
    ).toContain('Renamed VPC 55 to new.');
    expect(
      renderTirVpcResult(
        {
          action: 'update',
          changed: false,
          item: vpc(),
          vpc_id: 55,
          waited: false
        },
        false
      )
    ).toContain('already named prod-vpc');
    expect(
      renderTirVpcResult(
        { action: 'delete', cancelled: true, vpc_id: 55, waited: false },
        false
      )
    ).toContain('Deletion cancelled');
    expect(
      renderTirVpcResult(
        { action: 'delete', cancelled: false, vpc_id: 55, waited: false },
        false
      )
    ).toContain('Deleted VPC 55');
  });
});

describe('tir registry formatter', () => {
  it('serialises for --json', () => {
    const result = { action: 'list', items: [] } as TirRegistryCommandResult;
    expect(JSON.parse(renderTirRegistryResult(result, true))).toEqual(result);
  });

  it('prints registry lists and details', () => {
    expect(
      renderTirRegistryResult({ action: 'list', items: [] }, false)
    ).toContain('No registries found');
    expect(
      renderTirRegistryResult(
        {
          action: 'list',
          items: [
            {
              host: 'h',
              id: 1,
              location: null,
              name: 'r',
              size_gb: 5,
              username: 'u'
            },
            {
              host: null,
              id: 2,
              location: null,
              name: 'r2',
              size_gb: null,
              username: null
            }
          ]
        },
        false
      )
    ).toContain('r2');
    expect(
      renderTirRegistryResult(
        {
          action: 'get',
          item: {
            host: null,
            id: 1,
            location: null,
            name: 'r',
            size_gb: null,
            username: null
          }
        },
        false
      )
    ).toContain('r');
    expect(
      renderTirRegistryResult(
        {
          action: 'create',
          items: [
            {
              host: null,
              id: 1,
              location: null,
              name: 'r',
              size_gb: null,
              username: null
            }
          ],
          waited: false
        },
        false
      )
    ).toContain('Created registry.');
  });

  it('prints delete, credential, repositories and tags', () => {
    expect(
      renderTirRegistryResult(
        { action: 'delete', cancelled: true, registry_id: 1, waited: false },
        false
      )
    ).toContain('Deletion cancelled');
    expect(
      renderTirRegistryResult(
        { action: 'delete', cancelled: false, registry_id: 1, waited: false },
        false
      )
    ).toContain('Deletion of registry 1 started');
    expect(
      renderTirRegistryResult(
        {
          action: 'credential-get',
          item: { host: 'h', password: 'p', username: 'u' },
          registry_id: 1
        },
        false
      )
    ).toContain('docker login h');
    expect(
      renderTirRegistryResult(
        { action: 'repository-list', items: [], registry_id: 1 },
        false
      )
    ).toContain('No repositories');
    expect(
      renderTirRegistryResult(
        {
          action: 'repository-list',
          registry_id: 1,
          items: [
            {
              image: 'i',
              name: 'r',
              pull_count: 1,
              tag_count: 2,
              updated_at: null
            },
            {
              image: 'i',
              name: 'r2',
              pull_count: null,
              tag_count: null,
              updated_at: '2026-12-01'
            }
          ]
        },
        false
      )
    ).toContain('r2');
    expect(
      renderTirRegistryResult(
        {
          action: 'tag-list',
          missing_images: null,
          total_images: null,
          items: [],
          registry_id: 1,
          repository: 'r'
        },
        false
      )
    ).toContain('No tags');
    expect(
      renderTirRegistryResult(
        {
          action: 'tag-list',
          missing_images: null,
          total_images: null,
          registry_id: 1,
          repository: 'r',
          items: [
            {
              digest: 'd',
              image: 'i',
              pushed_at: null,
              size_mb: null,
              tag: null
            },
            {
              digest: 'd',
              image: 'i',
              pushed_at: '2026-12-01',
              size_mb: 5,
              tag: 'v1'
            }
          ]
        },
        false
      )
    ).toContain('(untagged)');
  });

  it('prints image deletes', () => {
    expect(
      renderTirRegistryResult(
        {
          action: 'repository-delete',
          cancelled: true,
          registry_id: 1,
          repository: 'r',
          waited: false
        },
        false
      )
    ).toContain('Deletion cancelled');
    expect(
      renderTirRegistryResult(
        {
          action: 'repository-delete',
          cancelled: false,
          registry_id: 1,
          repository: 'r',
          waited: false
        },
        false
      )
    ).toContain('Deleted repository r.');
    expect(
      renderTirRegistryResult(
        {
          action: 'tag-delete',
          cancelled: false,
          registry_id: 1,
          repository: 'r',
          tag: 'v1',
          waited: false
        },
        false
      )
    ).toContain('Deleted r:v1');
  });
});

function alert(overrides: Partial<TirAlertItem> = {}): TirAlertItem {
  return {
    attached: [],
    created_at: null,
    duration: '5m',
    group_ids: [1],
    id: 1,
    location: 'Delhi',
    metric: 'cpu',
    name: 'cpu high',
    operator: '>',
    resource_type: 'node',
    severity: 'warning',
    threshold: 80,
    unit: '%',
    ...overrides
  };
}

function group(overrides: Partial<TirAlertGroupItem> = {}): TirAlertGroupItem {
  return {
    alert_ids: [1],
    description: 'team',
    id: 2,
    member_ids: [3],
    name: 'ops',
    type: 'email',
    url_host: null,
    ...overrides
  };
}

describe('tir alert formatter', () => {
  it('serialises for --json', () => {
    const result = {
      action: 'list',
      items: [alert()]
    } as TirAlertCommandResult;
    expect(JSON.parse(renderTirAlertResult(result, true))).toEqual(result);
  });

  it('prints alert lists and details', () => {
    expect(
      renderTirAlertResult({ action: 'list', items: [] }, false)
    ).toContain('No alerts found.');
    expect(
      renderTirAlertResult(
        {
          action: 'list',
          items: [
            alert(),
            alert({
              duration: null,
              unit: null,
              attached: [{ id: 1, name: 'vm' }]
            })
          ]
        },
        false
      )
    ).toContain('cpu high');
    expect(
      renderTirAlertResult(
        {
          action: 'get',
          item: alert({ attached: [{ id: 1, name: 'vm' }] })
        },
        false
      )
    ).toContain('vm (1)');
    expect(
      renderTirAlertResult(
        {
          action: 'get',
          item: alert({
            attached: [],
            duration: null,
            location: null,
            unit: null
          })
        },
        false
      )
    ).toContain('Attached:  none');
  });

  it('prints alert create, update and delete', () => {
    expect(
      renderTirAlertResult(
        { action: 'create', items: [alert()], waited: false },
        false
      )
    ).toContain('Created alert 1.');
    expect(
      renderTirAlertResult(
        {
          action: 'update',
          alert_id: 1,
          changed: true,
          item: alert(),
          waited: false
        },
        false
      )
    ).toContain('Updated alert 1.');
    expect(
      renderTirAlertResult(
        {
          action: 'update',
          alert_id: 1,
          changed: false,
          item: alert(),
          waited: false
        },
        false
      )
    ).toContain('ID:        1');
    expect(
      renderTirAlertResult(
        { action: 'delete', alert_id: 1, cancelled: true, waited: false },
        false
      )
    ).toContain('Deletion cancelled.');
    expect(
      renderTirAlertResult(
        { action: 'delete', alert_id: 1, cancelled: false, waited: false },
        false
      )
    ).toContain('Deleted alert 1.');
  });

  it('prints alert group views', () => {
    expect(
      renderTirAlertResult({ action: 'group-list', items: [] }, false)
    ).toContain('No notification groups');
    expect(
      renderTirAlertResult(
        {
          action: 'group-list',
          items: [group(), group({ url_host: 'hooks.example.com' })]
        },
        false
      )
    ).toContain('hooks.example.com');
    expect(
      renderTirAlertResult(
        {
          action: 'group-get',
          item: group({ description: null, url_host: null })
        },
        false
      )
    ).toContain('ops');
    expect(
      renderTirAlertResult(
        { action: 'group-get', item: group({ url_host: 'hooks.example.com' }) },
        false
      )
    ).toContain('Sends to:');
    expect(
      renderTirAlertResult(
        { action: 'group-create', items: [group()], waited: false },
        false
      )
    ).toContain('Created notification group 2.');
    expect(
      renderTirAlertResult(
        {
          action: 'group-update',
          alert_group_id: 2,
          changed: true,
          item: group(),
          waited: false
        },
        false
      )
    ).toContain('Updated notification group 2.');
    expect(
      renderTirAlertResult(
        {
          action: 'group-update',
          alert_group_id: 2,
          changed: false,
          item: group(),
          waited: false
        },
        false
      )
    ).toContain('ID:          2');
  });
});
