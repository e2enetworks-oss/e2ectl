import type { TirNotebookApiItem } from '../../../../src/tir/notebook/index.js';

// One /notebooks/ detail as the API returns it (made-up values).
export const NOTEBOOK: TirNotebookApiItem & { created_by: unknown } = {
  add_ons: { tensorboard: 'https://notebooks.example.com/tb/4821' },
  app: { id: 3, is_ssh_required: false, name: 'jupyter_labs' },
  app_url: 'https://notebooks.example.com/4821/lab',
  committed_info: null,
  created_at: '2026-12-04T09:35:18Z',
  created_by: { email: 'someone@example.com', first_name: 'Some' },
  disk_size_in_gb: 200,
  e2e_registry_id: null,
  e2e_registry_image_url: '',
  egress_gateway_ip: '198.51.100.7',
  free_disk_size_in_gb: 200,
  id: 4821,
  image_details: { name: 'PyTorch', version: '2.8', version_id: 12 },
  image_type: 'pre-built',
  init_scripts: [{ id: 9, name: 'setup-env' }],
  is_actions_disabled: false,
  is_internet_blocked: false,
  is_spot_instance: false,
  is_ssh_enabled: true,
  kind: 'container',
  location: 'Delhi',
  name: 'train-1',
  node_local_storage: 0,
  public_ip: '203.0.113.10',
  reserve_ip: null,
  sku_details: {
    plan: {
      committed_days: 0,
      currency: 'INR',
      sku_item_price_id: 1565,
      sku_type: 'hourly',
      unit_price: 98
    },
    specs: {
      cpu: 8,
      gpu: 1,
      gpu_card_type: 'V100',
      gpu_memory: 32,
      memory: 120,
      name: 'GDC.V100-8.120GB',
      series: 'GPU',
      sku_id: 77
    }
  },
  ssh_keys: [{ label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' }],
  status: 'ready',
  updated_at: '2026-12-04T09:37:01Z',
  vpc_ips: null
};
