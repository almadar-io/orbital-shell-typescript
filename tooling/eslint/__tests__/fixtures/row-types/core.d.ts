export type FieldValue = string | number | boolean | null;
export type EntityRow = { id?: string } & Record<string, FieldValue>;
export type EntityWith<S extends object> = EntityRow & S;
