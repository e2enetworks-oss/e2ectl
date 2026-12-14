import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand } from '../api.js';
import { flattenPlanGroups } from '../plan/index.js';
import type { TirModelLibraryClient } from './client.js';
import type {
  TirModelLibraryApiItem,
  TirModelLibraryFact,
  TirModelLibraryGetCommandResult,
  TirModelLibraryItem,
  TirModelLibraryListCommandResult,
  TirModelLibraryListOptions
} from './types.js';

export interface TirModelLibraryServiceDependencies {
  createTirModelLibraryClient(
    credentials: ResolvedTirCredentials
  ): TirModelLibraryClient;
  store: CredentialResolutionStore;
}

export class TirModelLibraryService {
  constructor(
    private readonly dependencies: TirModelLibraryServiceDependencies
  ) {}

  async list(
    options: TirModelLibraryListOptions
  ): Promise<TirModelLibraryListCommandResult> {
    const client = await this.createClient(options);
    const search = options.search?.trim().toLowerCase();
    let rows: TirModelLibraryApiItem[];
    try {
      rows = await client.listModels();
    } catch (error: unknown) {
      throw explainCatalogueError(error, undefined);
    }

    const items = rows.map(toTirModelLibraryItem).filter((item) => {
      if (search === undefined || search === '') {
        return true;
      }
      return [item.name, item.provider ?? '', item.slug].some((value) =>
        value.toLowerCase().includes(search)
      );
    });
    return { action: 'list', items };
  }

  async get(
    slug: string,
    options: TirModelLibraryListOptions
  ): Promise<TirModelLibraryGetCommandResult> {
    const wanted = slug.trim();
    if (wanted === '') {
      throw new CliError('Model slug cannot be empty.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass a slug from \`${formatTirCommand('model-library list')}\`.`
      });
    }
    const client = await this.createClient(options);
    let row: TirModelLibraryApiItem;
    try {
      row = await client.getModel(wanted);
    } catch (error: unknown) {
      throw explainCatalogueError(error, wanted);
    }

    return { action: 'get', item: toTirModelLibraryDetail(row) };
  }

  private async createClient(
    options: TirModelLibraryListOptions
  ): Promise<TirModelLibraryClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return this.dependencies.createTirModelLibraryClient(credentials);
  }
}

// The catalogue card. Staff-only fields (optimized_profiles,
// optimised_framework_version_id) never reach output.
export function toTirModelLibraryItem(
  row: TirModelLibraryApiItem
): TirModelLibraryItem {
  return {
    description: row.description ?? null,
    facts:
      row.facts === undefined || row.facts === null || row.facts.length === 0
        ? standardFacts(row)
        : row.facts.map((fact) => ({ label: fact.label, value: fact.value })),
    hf_model_id: row.hf_model_id ?? null,
    modality: row.modality ?? null,
    name: row.name,
    provider: row.provider ?? null,
    requires_hf_integration: row.requires_hf_integration === true,
    runs_on: row.runs_on ?? [],
    slug: row.slug,
    tags: row.tags ?? []
  };
}

// A model without facts of its own is described, as the console does, by its
// parameter count, context window and smallest variant footprint.
// ponytail: min over every variant; the console also drops variants no TIR GPU
// can serve, so this can show a smaller figure for such a model.
function standardFacts(row: TirModelLibraryApiItem): TirModelLibraryFact[] {
  const facts: TirModelLibraryFact[] = [];
  const params = row.metadata?.parameter_count;
  if (params !== undefined && params !== null && String(params) !== '') {
    facts.push({ label: 'Parameters', value: String(params) });
  }
  const context = row.metadata?.context_length;
  if (typeof context === 'number' && context > 0) {
    const value =
      context >= 1024 * 1024
        ? `${Math.round(context / (1024 * 1024))}M`
        : `${Math.round(context / 1024)}K`;
    facts.push({ label: 'Context', value });
  }
  const vram = (row.variants ?? [])
    .map((variant) => variant.vram_minimum_gb)
    .filter((gb): gb is number => typeof gb === 'number' && gb > 0);
  if (vram.length > 0) {
    facts.push({ label: 'Min VRAM', value: `${Math.min(...vram)} GB` });
  }
  return facts;
}

function toTirModelLibraryDetail(
  row: TirModelLibraryApiItem
): TirModelLibraryItem {
  const planGroups = row.hardware;
  return {
    ...toTirModelLibraryItem(row),
    hardware:
      planGroups === undefined || planGroups === null
        ? []
        : // A catalogue model runs on a GPU; the console offers no CPU plan.
          flattenPlanGroups(planGroups).filter((plan) =>
            /^gpu/i.test(plan.series)
          )
  };
}

function explainCatalogueError(
  error: unknown,
  slug: string | undefined
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  if (error.httpStatus === 404) {
    return new CliError(
      slug === undefined
        ? 'The model catalogue could not be read.'
        : `No catalogue model with slug "${slug}".`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Check the slug with \`${formatTirCommand('model-library list')}\`.`
      }
    );
  }

  // A 401 is about the saved key or token, not the catalogue: keep the
  // shared auth message and next step.
  if (error.httpStatus === 401) {
    return error;
  }

  if (error.httpStatus === 412 || error.code === 'API_REQUEST_FAILED') {
    return new CliError('The model catalogue is not available right now.', {
      cause: error,
      code: 'API_REQUEST_FAILED',
      exitCode: error.exitCode,
      suggestion: 'Try again later. If it keeps failing, contact support.'
    });
  }

  return error;
}
