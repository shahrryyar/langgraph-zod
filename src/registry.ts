import type { DerivedSchemas, RegistryEntry, SchemaDiff } from "./types";
import { RegistryError } from "./errors";

export interface RegisterOptions {
  tags?: string[];
  description?: string;
}

export class GraphSchemaRegistry {
  private entries: RegistryEntry[] = [];

  register(name: string, version: string, schemas: DerivedSchemas, options?: RegisterOptions): RegistryEntry {
    const existing = this.entries.find(e => e.name === name && e.version === version);
    if (existing) {
      throw new RegistryError(`Schema ${name}@${version} already exists`);
    }
    const entry: RegistryEntry = {
      name,
      version,
      schemas,
      createdAt: new Date(),
      tags: options?.tags,
      description: options?.description,
    };
    this.entries.push(entry);
    return entry;
  }

  get(name: string, version?: string): RegistryEntry | undefined {
    const matching = this.entries.filter(e => e.name === name);
    if (matching.length === 0) return undefined;
    if (version) return matching.find(e => e.version === version);
    
    return matching.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  }

  list(filter?: { name?: string; tags?: string[] }): RegistryEntry[] {
    return this.entries.filter(e => {
      if (filter?.name && e.name !== filter.name) return false;
      if (filter?.tags && filter.tags.length > 0) {
        if (!e.tags) return false;
        if (!filter.tags.some(t => e.tags!.includes(t))) return false;
      }
      return true;
    });
  }

  getVersions(name: string): string[] {
    return this.entries.filter(e => e.name === name).map(e => e.version);
  }

  diff(name: string, versionA: string, versionB: string): SchemaDiff {
    const a = this.get(name, versionA);
    const b = this.get(name, versionB);
    if (!a || !b) throw new RegistryError("Missing schema version for diff");

    const getShape = (schema: any) => {
      if (schema instanceof Object && 'shape' in schema && typeof schema.shape === 'object') {
         return schema.shape;
      }
      if (schema && schema._def && typeof schema._def.shape === 'function') {
         return schema._def.shape();
      }
      return {};
    };

    const shapeA = getShape(a.schemas.outputSchema);
    const shapeB = getShape(b.schemas.outputSchema);
    
    const keysA = Object.keys(shapeA);
    const keysB = Object.keys(shapeB);

    const addedKeys = keysB.filter(k => !keysA.includes(k));
    const removedKeys = keysA.filter(k => !keysB.includes(k));
    const changedKeys: string[] = [];

    for (const k of keysA) {
      if (keysB.includes(k)) {
        const typeA = shapeA[k]?._def?.typeName || shapeA[k]?.constructor?.name;
        const typeB = shapeB[k]?._def?.typeName || shapeB[k]?.constructor?.name;
        if (typeA !== typeB) {
          changedKeys.push(k);
        }
      }
    }

    const isBreaking = removedKeys.length > 0 || changedKeys.length > 0;
    
    return {
      addedKeys,
      removedKeys,
      changedKeys,
      isBreaking,
      summary: isBreaking ? "Breaking changes detected" : "No breaking changes"
    };
  }

  remove(name: string, version: string): boolean {
    const index = this.entries.findIndex(e => e.name === name && e.version === version);
    if (index === -1) return false;
    this.entries.splice(index, 1);
    return true;
  }

  export(): string {
    return JSON.stringify(this.entries);
  }

  import(data: string): void {
    const parsed = JSON.parse(data);
    this.entries = parsed.map((e: any) => ({
      ...e,
      createdAt: new Date(e.createdAt)
    }));
  }
}
