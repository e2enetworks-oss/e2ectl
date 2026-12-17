import { Command } from 'commander';

export function addProfileOption<TCommand extends Command>(
  command: TCommand
): TCommand {
  return command.option(
    '--profile <profile>',
    'Saved profile to use for this command (default: E2E_PROFILE, then the default profile).'
  );
}

export function addContextOptions<TCommand extends Command>(
  command: TCommand
): TCommand {
  return addProfileOption(command)
    .option(
      '--project-id <projectId>',
      'Override the project id for this command.'
    )
    .option('--location <location>', 'Override the location for this command.');
}

// The flags addTirContextOptions adds.
export interface TirContextOptions {
  accountId?: string;
  profile?: string;
  location?: string;
  projectId?: string;
}

// TIR commands that work inside a project. Each flag wins over its
// E2E_TIR_* environment variable and over the profile's saved TIR context.
export function addTirContextOptions<TCommand extends Command>(
  command: TCommand
): TCommand {
  return addProfileOption(command)
    .option(
      '--account-id <accountId>',
      'TIR account id for this command (from tir account list).'
    )
    .option(
      '--project-id <projectId>',
      'TIR project id for this command (from tir project list).'
    )
    .option(
      '--location <location>',
      'TIR location for this command: Delhi, Chennai or Chennai3.'
    );
}
