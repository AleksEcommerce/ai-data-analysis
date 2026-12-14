// Tools the analyst may call. Each tool is { name, description, input_schema, run(input) };
// a new capability of the agent is a new tool module added to the registry.

export function createToolRegistry(tools) {
  const byName = new Map();
  for (const tool of tools) {
    if (!tool?.name || typeof tool.run !== 'function') throw new Error('Tool needs a name and run()');
    if (byName.has(tool.name)) throw new Error(`Duplicate tool ${tool.name}`);
    byName.set(tool.name, tool);
  }
  return {
    definitions: [...byName.values()].map(({ name, description, input_schema }) => ({ name, description, input_schema })),
    names: [...byName.keys()],
    async execute(name, input) {
      const tool = byName.get(name);
      if (!tool) throw new Error(`Неизвестный инструмент: ${name}`);
      return tool.run(input ?? {});
    },
  };
}
