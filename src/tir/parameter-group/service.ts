import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { formatTirCommand } from '../api.js';
import type { TirParameterGroupClient } from './client.js';
import type {
  TirParameterGroupApiItem,
  TirParameterGroupContextOptions,
  TirParameterGroupCreateCommandResult,
  TirParameterGroupCreateOptions,
  TirParameterGroupDeleteCommandResult,
  TirParameterGroupDeleteOptions,
  TirParameterGroupGetCommandResult,
  TirParameterGroupItem,
  TirParameterGroupListCommandResult,
  TirParameterGroupTemplateDetailItem,
  TirParameterGroupTemplateGetCommandResult,
  TirParameterGroupTemplateItem,
  TirParameterGroupTemplateListCommandResult,
  TirParameterGroupTemplateParameter,
  TirParameterGroupUpdateCommandResult,
  TirParameterGroupUpdateOptions,
  TirParameterGroupUpdateRequest
} from './types.js';

const NAME_PATTERN = /^[a-z][a-z0-9-]{2,62}$/;
const MAX_DESCRIPTION_LENGTH = 255;

export interface TirParameterGroupServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirParameterGroupClient(
    credentials: ResolvedTirCredentials
  ): TirParameterGroupClient;
  isInteractive: boolean;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

interface ParameterGroupContext {
  client: TirParameterGroupClient;
  projectId: string;
}

export class TirParameterGroupService {
  constructor(
    private readonly dependencies: TirParameterGroupServiceDependencies
  ) {}

  async list(
    options: TirParameterGroupContextOptions
  ): Promise<TirParameterGroupListCommandResult> {
    const { client } = await this.createClient(options);
    return {
      action: 'list',
      items: (await client.listParameterGroups()).map(toItem)
    };
  }

  async get(
    parameterGroupId: string,
    options: TirParameterGroupContextOptions
  ): Promise<TirParameterGroupGetCommandResult> {
    const id = normalizeParameterGroupId(parameterGroupId);
    const { client } = await this.createClient(options);
    return { action: 'get', item: await getGroup(client, id) };
  }

  async create(
    options: TirParameterGroupCreateOptions
  ): Promise<TirParameterGroupCreateCommandResult> {
    const name = normalizeName(options.name);
    const description = normalizeDescription(options.description);
    const templateId = normalizePositiveId(
      options.templateId,
      'Template ID',
      '--template-id'
    );
    const parameters = parseAssignments(options.parameter ?? []);
    const { client } = await this.createClient(options);
    const template = await getTemplate(client, templateId);
    validateParameters(parameters, template.parameters);

    const created = await client.createParameterGroup({
      description,
      name,
      parameters,
      template_id: templateId
    });
    return { action: 'create', items: [toItem(created)], waited: false };
  }

  // eslint-disable-next-line complexity
  async update(
    parameterGroupId: string,
    options: TirParameterGroupUpdateOptions
  ): Promise<TirParameterGroupUpdateCommandResult> {
    const id = normalizeParameterGroupId(parameterGroupId);
    const name =
      options.name === undefined ? undefined : normalizeName(options.name);
    const description =
      options.description === undefined
        ? undefined
        : normalizeDescription(options.description);
    const assignments = parseAssignments(options.parameter ?? []);
    const unset = (options.unsetParameter ?? []).map((value) =>
      normalizeRequiredString(value, 'Parameter name', '--unset-parameter')
    );
    if (
      options.clearParameters === true &&
      (Object.keys(assignments).length > 0 || unset.length > 0)
    ) {
      throw usageError(
        'Give --clear-parameters on its own.',
        'Do not combine --clear-parameters with --parameter or --unset-parameter.'
      );
    }

    const { client } = await this.createClient(options);
    const current = await getGroup(client, id);
    const template = await getTemplate(client, current.template_id);
    validateParameters(assignments, template.parameters);

    const parameterChange =
      options.clearParameters === true ||
      Object.keys(assignments).length > 0 ||
      unset.length > 0;
    const parameters =
      options.clearParameters === true
        ? {}
        : { ...current.parameters, ...assignments };
    for (const key of unset) {
      delete parameters[key];
    }

    const change: TirParameterGroupUpdateRequest = {};
    if (name !== undefined && name !== current.name) {
      change.name = name;
    }
    if (description !== undefined && description !== current.description) {
      change.description = description;
    }
    if (
      parameterChange &&
      JSON.stringify(parameters) !== JSON.stringify(current.parameters)
    ) {
      change.parameters = parameters;
    }

    if (Object.keys(change).length === 0) {
      return {
        action: 'update',
        apply_failed: [],
        changed: false,
        item: current,
        parameter_group_id: id,
        waited: false
      };
    }

    if (current.attached_databases.length > 0) {
      const names = current.attached_databases
        .map((database) => database.name)
        .join(', ');
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `This applies to running databases ${names} now. Some values take effect only after a restart. Continue?`
      );
      if (!confirmed) {
        return {
          action: 'update',
          apply_failed: [],
          changed: false,
          item: current,
          parameter_group_id: id,
          waited: false
        };
      }
    }

    const updated = await client.updateParameterGroup(id, change);
    return {
      action: 'update',
      apply_failed: updated.apply_failed ?? [],
      changed: true,
      item: toItem(updated),
      parameter_group_id: id,
      waited: false
    };
  }

  async delete(
    parameterGroupId: string,
    options: TirParameterGroupDeleteOptions
  ): Promise<TirParameterGroupDeleteCommandResult> {
    const id = normalizeParameterGroupId(parameterGroupId);
    const { client } = await this.createClient(options);
    const current = await getGroup(client, id);
    if (current.is_attached) {
      throw new CliError(`Parameter group ${id} is attached to a database.`, {
        code: 'TIR_DATABASE_PARAMETER_GROUP_IN_USE',
        details: current.attached_databases.map(
          (database) => `${database.id}: ${database.name}`
        ),
        exitCode: EXIT_CODES.general,
        suggestion: current.attached_databases
          .map(
            (database) =>
              `Detach it first: \`${formatTirCommand(`database parameter-group detach ${database.id}`)}\`.`
          )
          .join(' ')
      });
    }

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete parameter group ${id} (${current.name})? This cannot be undone.`,
      'parameter group name',
      current.name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        parameter_group_id: id,
        waited: false
      };
    }

    try {
      await client.deleteParameterGroup(id);
    } catch (error: unknown) {
      throw explainGroupError(error, id);
    }
    return {
      action: 'delete',
      cancelled: false,
      parameter_group_id: id,
      waited: false
    };
  }

  async listTemplates(
    options: TirParameterGroupContextOptions
  ): Promise<TirParameterGroupTemplateListCommandResult> {
    const { client } = await this.createClient(options);
    return {
      action: 'template-list',
      items: (await client.listTemplates()).map(
        (template): TirParameterGroupTemplateItem => ({
          engine: template.engine,
          engine_version: template.engine_version,
          family: template.family,
          id: template.id
        })
      )
    };
  }

  async getTemplate(
    templateId: string,
    options: TirParameterGroupContextOptions
  ): Promise<TirParameterGroupTemplateGetCommandResult> {
    const id = normalizePositiveId(templateId, 'Template ID', '<templateId>');
    const { client } = await this.createClient(options);
    const template = await getTemplate(client, id);
    return {
      action: 'template-get',
      item: {
        engine: template.engine,
        engine_version: template.engine_version,
        family: template.family,
        id: template.id,
        parameters: template.parameters
      }
    };
  }

  private async createClient(
    options: TirParameterGroupContextOptions
  ): Promise<ParameterGroupContext> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirParameterGroupClient(credentials),
      projectId: credentials.project_id ?? ''
    };
  }
}

export function toItem(group: TirParameterGroupApiItem): TirParameterGroupItem {
  const { engine, version } = splitFamily(group.family);
  return {
    attached_databases: group.attached_databases ?? [],
    description: group.description ?? '',
    engine,
    engine_version: version,
    family: group.family,
    id: group.id,
    is_attached: group.is_attached === true,
    name: group.name,
    parameters: group.parameters ?? {},
    template_id: group.template_id
  };
}

function splitFamily(family: string): { engine: string; version: string } {
  const dash = family.indexOf('-');
  return dash === -1
    ? { engine: family, version: '' }
    : { engine: family.slice(0, dash), version: family.slice(dash + 1) };
}

async function getGroup(
  client: TirParameterGroupClient,
  id: number
): Promise<TirParameterGroupItem> {
  try {
    return toItem(await client.getParameterGroup(id));
  } catch (error: unknown) {
    throw explainGroupError(error, id);
  }
}

async function getTemplate(
  client: TirParameterGroupClient,
  id: number
): Promise<TirParameterGroupTemplateDetailItem> {
  try {
    const template = await client.getTemplate(id);
    return {
      engine: template.engine,
      engine_version: template.engine_version,
      family: template.family,
      id: template.id,
      parameters: template.parameters ?? []
    };
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 404) {
      throw new CliError(`Parameter group template ${id} was not found.`, {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand('parameter-group template list')}\` to see the templates.`
      });
    }
    throw error;
  }
}

function explainGroupError(error: unknown, id: number): unknown {
  if (error instanceof AppError && error.httpStatus === 404) {
    return new CliError(
      `Parameter group ${id} was not found in this project and location.`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion:
          `Run \`${formatTirCommand('parameter-group list')}\`. ` +
          "Groups are visible only to the user who created them; a teammate's group shows as not found."
      }
    );
  }
  return error;
}

function normalizeParameterGroupId(value: string): number {
  return normalizePositiveId(value, 'Parameter group ID', '<parameterGroupId>');
}

function normalizeName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (!NAME_PATTERN.test(name)) {
    throw usageError(
      'Parameter group names start with a lowercase letter and use lowercase letters, digits and hyphens (3-63).',
      'Pass a --name such as fast-pg.'
    );
  }
  return name;
}

function normalizeDescription(value: string | undefined): string {
  if (value === undefined) {
    return '';
  }
  if (value.length > MAX_DESCRIPTION_LENGTH) {
    throw usageError(
      `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
      'Shorten --description.'
    );
  }
  return value;
}

function parseAssignments(values: readonly string[]): Record<string, string> {
  const parameters: Record<string, string> = {};
  for (const value of values) {
    const equals = value.indexOf('=');
    if (equals <= 0) {
      throw usageError(
        `--parameter "${value}" is not name=value.`,
        'Pass --parameter name=value, for example --parameter max_connections=200.'
      );
    }
    const name = value.slice(0, equals).trim();
    const parameterValue = value.slice(equals + 1).trim();
    if (name === '') {
      throw usageError(
        `--parameter "${value}" has no name.`,
        'Pass --parameter name=value.'
      );
    }
    parameters[name] = parameterValue;
  }
  return parameters;
}

function validateParameters(
  parameters: Record<string, string>,
  template: readonly TirParameterGroupTemplateParameter[]
): void {
  const byName = new Map(
    template.map((parameter) => [parameter.parameterName, parameter])
  );
  for (const [name, value] of Object.entries(parameters)) {
    const parameter = byName.get(name);
    if (parameter === undefined) {
      throw usageError(
        `Parameter "${name}" is not in this template.`,
        `Run \`${formatTirCommand('parameter-group template get <templateId>')}\` to see the tunable names.`
      );
    }
    if (parameter.isModifiable === false) {
      throw usageError(
        `Parameter "${name}" cannot be changed.`,
        'Pick a modifiable parameter from the template.'
      );
    }
    checkAllowedValue(name, value, parameter);
  }
}

// The console's rules: numbers check the range, a list checks its options, and
// free text is not checked.
function checkAllowedValue(
  name: string,
  value: string,
  parameter: TirParameterGroupTemplateParameter
): void {
  const allowed = (parameter.allowedValues ?? '').trim();
  const range = ALLOWED_RANGE.exec(allowed);
  const type = parameter.dataType;
  if (type === 'integer' || type === 'real' || (!type && range !== null)) {
    checkNumber(name, value, type !== 'real', range);
    return;
  }
  if (allowed === '' || type === 'string') {
    return;
  }

  // Options with spaces arrive quoted, while their current value does not.
  const options = allowed
    .split(',')
    .map((option) => option.trim().replace(/^"(.*)"$/u, '$1'));
  if (!options.includes(value)) {
    throw usageError(
      `Parameter "${name}" must be one of: ${options.join(', ')}.`,
      `Pass --parameter ${name}=<one of the listed values>.`
    );
  }
}

const ALLOWED_RANGE = /^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/u;

function checkNumber(
  name: string,
  value: string,
  whole: boolean,
  range: RegExpExecArray | null
): void {
  // Number('') is 0, and the databases read 100.0 or 1e3 as whole numbers.
  const number = value === '' ? NaN : Number(value);
  const kind = whole ? 'a whole number' : 'a number';
  if (!(whole ? Number.isInteger(number) : Number.isFinite(number))) {
    throw usageError(
      `Parameter "${name}" must be ${kind}${range === null ? '' : ` between ${range[1]} and ${range[2]}`}.`,
      `Pass --parameter ${name}=<value>.`
    );
  }
  if (
    range !== null &&
    (number < Number(range[1]) || number > Number(range[2]))
  ) {
    throw usageError(
      `Parameter "${name}" must be between ${range[1]} and ${range[2]}.`,
      `Pass --parameter ${name}=<value> in that range.`
    );
  }
}

function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}
