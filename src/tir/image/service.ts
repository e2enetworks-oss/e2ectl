import type { TirImageApiItem, TirImageItem } from './types.js';

// One row per version. Internal images and versions are never shown.
export function toTirImageItems(image: TirImageApiItem): TirImageItem[] {
  if (image.is_internal === true) {
    return [];
  }

  return (image.versions ?? [])
    .filter((version) => version.is_internal !== true)
    .map((version) => ({
      app: version.app?.name ?? '',
      cpu: hasText(version.cpu_image_url),
      description: version.description ?? '',
      gpu: hasText(version.gpu_image_url),
      image_id: image.image_id,
      image_name: image.name,
      version: version.version,
      version_id: version.image_version_id
    }));
}

function hasText(value: string | null | undefined): boolean {
  return value !== undefined && value !== null && value.trim() !== '';
}
