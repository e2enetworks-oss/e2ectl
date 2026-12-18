import type { Argument, Command } from 'commander';

import { formatTirCommand } from './api.js';

// Flags whose list command is not `tir <flag name> list`.
const FLAG_LISTS: Record<string, string> = {
  group: 'alert group list',
  snapshot: 'vm snapshot list'
};

// Says on every help page which command gives an id. Read from the command
// tree, so a new command gets it too. A text that already names its source
// stays as it is.
export function describeIdSources(tir: Command): void {
  visit(tir, [tir]);
}

function visit(command: Command, path: Command[]): void {
  command.registeredArguments.forEach((argument, index) => {
    const source = argumentSource(path, index);
    if (argument.description === '' && source !== undefined) {
      argument.description = `From \`${source}\`.`;
    }
  });
  for (const option of command.options) {
    const name = /^--(.+)-id$/.exec(option.long ?? '')?.[1];
    if (name === undefined || /\blist\b/.test(option.description)) {
      continue;
    }
    const source =
      command.name() === 'detach'
        ? attachedSource(path)
        : flagSource(path[0]!, name);
    if (source !== undefined) {
      option.description += ` From \`${source}\`.`;
    }
  }
  for (const child of command.commands) {
    visit(child, [...path, child]);
  }
}

// The list of the group the argument is named after (<vmId> under `vm
// snapshot` is a VM), or else the nearest list that takes exactly the
// arguments before this one: `node-pool list <clusterId>` gives <nodePoolId>,
// `kubernetes list` gives <clusterId>.
function argumentSource(path: Command[], index: number): string | undefined {
  const self = path.at(-1)!;
  const noun = self.registeredArguments[index]!.name()
    .replace(/Id$/, '')
    .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const sources = path
    .slice(1, -1)
    .map((group, depth) => ({
      group,
      list: childOf(group, 'list'),
      path: path.slice(1, depth + 2)
    }))
    .filter(
      ({ list }) =>
        list !== undefined &&
        list !== self &&
        list.registeredArguments.length === index
    );
  const source =
    sources.find(({ group }) => group.name() === noun) ?? sources.at(-1);
  return source && commandText([...source.path, source.list!]);
}

// What is attached now: the group's own list or get, or else the resource's.
function attachedSource(path: Command[]): string | undefined {
  for (let depth = path.length - 2; depth > 0; depth -= 1) {
    const group = path[depth]!;
    const read = childOf(group, 'list') ?? childOf(group, 'get');
    const chosen =
      read?.registeredArguments.length === 1 ? read : childOf(group, 'get');
    if (chosen?.registeredArguments.length === 1) {
      return commandText([...path.slice(1, depth + 1), chosen]);
    }
  }
  return undefined;
}

function flagSource(tir: Command, name: string): string | undefined {
  const known = FLAG_LISTS[name];
  if (known !== undefined) {
    return formatTirCommand(known);
  }
  const product = childOf(tir, name);
  const list = product && childOf(product, 'list');
  return product && list ? commandText([product, list]) : undefined;
}

function childOf(command: Command, name: string): Command | undefined {
  return command.commands.find((child) => child.name() === name);
}

function commandText(path: Command[]): string {
  const values = path
    .at(-1)!
    .registeredArguments.map((argument: Argument) => ` <${argument.name()}>`)
    .join('');
  return formatTirCommand(
    path.map((command) => command.name()).join(' ') + values
  );
}
