import { describe, expect, it } from 'vitest'
import { inferTypes, JsonTypeError } from './infer'

function run(json: string) {
  return inferTypes(json).code
}

describe('inferTypes', () => {
  it('throws on invalid JSON', () => {
    expect(() => inferTypes('{ not json')).toThrow(JsonTypeError)
  })

  it('infers primitives', () => {
    const code = run('{"name":"Ada","age":36,"active":true,"nickname":null}')
    expect(code).toContain('name: string;')
    expect(code).toContain('age: number;')
    expect(code).toContain('active: boolean;')
    expect(code).toContain('nickname: null;')
  })

  it('names the root interface Root by default', () => {
    expect(run('{"a":1}')).toContain('export interface Root {')
  })

  it('uses a custom root name', () => {
    expect(inferTypes('{"a":1}', { rootName: 'User' }).code).toContain('export interface User {')
  })

  it('quotes keys that are not valid identifiers', () => {
    expect(run('{"first-name":"Ada"}')).toContain('"first-name": string;')
  })

  it('creates nested interfaces named after the field', () => {
    const code = run('{"user":{"id":1,"name":"Ada"}}')
    expect(code).toContain('export interface User {')
    expect(code).toContain('user: User;')
  })

  it('singularises array element names', () => {
    const code = run('{"users":[{"id":1}]}')
    expect(code).toContain('users: User[];')
  })

  it('turns ies plurals into y for the type name', () => {
    const code = run('{"companies":[{"id":1}]}')
    expect(code).toContain('companies: Company[];')
    expect(code).toContain('export interface Company {')
  })

  it('merges object arrays into one interface with optional fields', () => {
    const code = run('{"items":[{"a":1},{"b":2}]}')
    expect(code).toContain('a?: number;')
    expect(code).toContain('b?: number;')
  })

  it('unions differing primitive array elements', () => {
    const code = run('{"tags":["x",1]}')
    expect(code).toContain('tags: (string | number)[];')
  })

  it('marks a field missing from one array item as optional', () => {
    const code = run('{"rows":[{"id":1,"note":"x"},{"id":2}]}')
    expect(code).toContain('id: number;')
    expect(code).toContain('note?: string;')
  })

  it('emits a type alias when the root is an array', () => {
    const code = run('[{"id":1},{"id":2}]')
    expect(code).toContain('export type Root = RootItem[]')
    expect(code).toContain('export interface RootItem {')
  })

  it('handles an empty array as unknown[]', () => {
    expect(run('{"list":[]}')).toContain('list: unknown[];')
  })

  it('handles an empty object', () => {
    expect(run('{}')).toContain('export interface Root {}')
  })

  it('handles deeply nested structures', () => {
    const code = run('{"a":{"b":{"c":{"d":1}}}}')
    expect(code).toContain('d: number;')
    expect(code).toContain('c: C;')
    expect(code).toContain('b: B;')
    expect(code).toContain('a: A;')
  })

  it('produces deterministic output', () => {
    const json = '{"z":1,"a":{"x":true}}'
    expect(run(json)).toBe(run(json))
  })

  it('reuses a type name when a matching shape is already declared', () => {
    const code = run('{"user":{"x":1},"users":[{"x":1}]}')
    expect(code).toContain('users: User[];')
    expect(code).not.toContain('unknown')
  })

  it('reuses a shape regardless of field order', () => {
    const code = run('{"user":{"x":1,"y":2},"users":[{"y":2,"x":1}]}')
    expect(code).toContain('users: User[];')
    expect(code).not.toContain('export interface User2')
  })

  it('keeps distinct shapes apart when names collide', () => {
    const code = run('{"user":{"x":1},"users":[{"y":"a"}]}')
    expect(code).toContain('export interface User {')
    expect(code).toContain('export interface User2 {')
    expect(code).toContain('users: User2[];')
  })

  it('singularises irregular plurals', () => {
    expect(run('{"people":[{"id":1}]}')).toContain('people: Person[];')
    expect(run('{"children":[{"id":1}]}')).toContain('children: Child[];')
    expect(run('{"addresses":[{"id":1}]}')).toContain('addresses: Address[];')
  })

  it('leaves already-singular and uncountable names alone', () => {
    expect(run('{"series":[{"id":1}]}')).toContain('series: Series[];')
    expect(run('{"status":[{"id":1}]}')).toContain('status: Status[];')
    expect(run('{"data":[{"id":1}]}')).toContain('data: Data[];')
  })

  it('does not shrink short words that end in s', () => {
    expect(run('{"class":[{"id":1}]}')).toContain('class: Class[];')
  })

  it('unions an object with a primitive in an array', () => {
    const code = run('{"value":[{"a":1},2]}')
    expect(code).toContain('value: (Value | number)[];')
    expect(code).toContain('export interface Value {')
  })

  it('dedupes repeated shapes in an array', () => {
    const code = run('[{"id":1},{"id":2},{"id":3}]')
    expect(code.match(/export interface/g)?.length).toBe(1)
  })

  it('renders type aliases when asked', () => {
    const code = inferTypes('{"user":{"id":1}}', { style: 'type' }).code
    expect(code).toContain('export type Root = {')
    expect(code).toContain('export type User = {')
    expect(code).not.toContain('interface')
  })

  it('renders an empty object as Record<string, never> in type style', () => {
    expect(inferTypes('{}', { style: 'type' }).code).toContain('export type Root = Record<string, never>')
  })

  it('omits export when asked', () => {
    const code = inferTypes('{"a":1}', { exported: false }).code
    expect(code).toContain('interface Root {')
    expect(code).not.toContain('export ')
  })

  it('reports the root type name and counts', () => {
    const result = inferTypes('{"user":{"id":1},"tags":["a"]}', { rootName: 'payload' })
    expect(result.rootType).toBe('Payload')
    expect(result.typeCount).toBe(2)
    expect(result.fieldCount).toBe(3)
  })

  it('counts a root alias as a type', () => {
    const result = inferTypes('[{"id":1}]')
    expect(result.typeCount).toBe(2)
    expect(result.rootType).toBe('Root')
  })

  it('sanitises a root name that is not an identifier', () => {
    expect(inferTypes('{"a":1}', { rootName: '2 cool-name' }).code).toContain('export interface Type2CoolName {')
  })

  it('handles unicode keys and values', () => {
    const code = run('{"naïve":"café","emoji 🎉":[{"ok":true}]}')
    expect(code).toContain('naïve: string;')
    expect(code).toContain('"emoji 🎉": Emoji[];')
  })

  it('keeps nulls as their own union member', () => {
    expect(run('{"a":[1,null]}')).toContain('a: (number | null)[];')
  })

  it('stays fast on a large array of records', () => {
    const items = Array.from({ length: 4000 }, (_, index) => ({ id: index, name: `item ${index}`, tags: ['a', 'b'] }))
    const start = performance.now()
    const code = inferTypes(JSON.stringify({ items })).code
    const elapsed = performance.now() - start
    expect(code).toContain('items: Item[];')
    expect(elapsed).toBeLessThan(1500)
  })
})

describe('inferTypes errors', () => {
  it('names the line and column of a syntax error', () => {
    let caught: unknown
    try {
      inferTypes('{\n  "a": 1\n  "b": 2\n}')
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(JsonTypeError)
    const err = caught as JsonTypeError
    expect(err.line).toBe(3)
    expect(err.message).toMatch(/line 3/i)
    expect(err.message).toMatch(/missing comma/i)
  })

  it('explains an unclosed value', () => {
    expect(() => inferTypes('{"a": [1, 2')).toThrow(/ends before a value is complete|Not valid JSON/i)
  })

  it('explains empty input', () => {
    expect(() => inferTypes('')).toThrow(/Not valid JSON/)
  })

  it('refuses absurdly deep nesting with a clear message', () => {
    const deep = '['.repeat(400) + ']'.repeat(400)
    expect(() => inferTypes(deep)).toThrow(/more than 200 levels deep/)
  })

  it('still accepts nesting inside the limit', () => {
    const deep = '['.repeat(50) + '1' + ']'.repeat(50)
    expect(inferTypes(deep).code).toContain('export type Root =')
  })
})
