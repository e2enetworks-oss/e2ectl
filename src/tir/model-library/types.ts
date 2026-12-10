import type { TirContextOptions } from '../../app/context-options.js';
import type { TirPlanApiGroups, TirPlanItem } from '../plan/index.js';

export interface TirModelLibraryFact {
  label: string;
  value: string;
}

// What the API returns. Staff-only optimized_profiles and
// optimised_framework_version_id arrive too and are stripped by the
// normalizer; the recipe framework is not offered by the CLI.
export interface TirModelLibraryApiItem {
  description?: string | null;
  facts?: TirModelLibraryFact[] | null;
  // Detail only: the SKU groups the model fits.
  hardware?: TirPlanApiGroups | null;
  hf_model_id?: string | null;
  metadata?: {
    context_length?: number | null;
    parameter_count?: number | string | null;
  } | null;
  modality?: string | null;
  name: string;
  provider?: string | null;
  requires_hf_integration?: boolean | null;
  runs_on?: string[] | null;
  slug: string;
  tags?: string[] | null;
  variants?: { vram_minimum_gb?: number | null }[] | null;
}

export interface TirModelLibraryItem {
  description: string | null;
  facts: TirModelLibraryFact[];
  hf_model_id: string | null;
  // Detail only; omitted from list rows.
  hardware?: TirPlanItem[];
  modality: string | null;
  name: string;
  provider: string | null;
  requires_hf_integration: boolean;
  runs_on: string[];
  slug: string;
  tags: string[];
}

export type TirModelLibraryContextOptions = TirContextOptions;

export interface TirModelLibraryListOptions extends TirContextOptions {
  search?: string;
}

export interface TirModelLibraryListCommandResult {
  action: 'list';
  items: TirModelLibraryItem[];
}

export interface TirModelLibraryGetCommandResult {
  action: 'get';
  item: TirModelLibraryItem;
}

export type TirModelLibraryCommandResult =
  TirModelLibraryGetCommandResult | TirModelLibraryListCommandResult;
