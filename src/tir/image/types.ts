export interface TirImageApiVersion {
  app?: { display_name?: string; is_ssh_required?: boolean; name?: string };
  // Where the version's CPU and GPU builds live; empty when there is none.
  cpu_image_url?: string | null;
  description?: string;
  gpu_image_url?: string | null;
  image_version_id: number;
  is_internal?: boolean;
  version: string;
}

export interface TirImageApiItem {
  image_id: number;
  is_internal?: boolean;
  name: string;
  versions?: TirImageApiVersion[];
}

export interface TirImageQuery {
  appName?: string | undefined;
  notAppName?: string | undefined;
}

// One row per image version: the version id is what a create takes.
export interface TirImageItem {
  app: string;
  // Whether the version runs on CPU plans, and on GPU plans.
  cpu: boolean;
  description: string;
  gpu: boolean;
  image_id: number;
  image_name: string;
  version: string;
  version_id: number;
}
