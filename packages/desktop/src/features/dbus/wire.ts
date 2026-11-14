/**
 * The D-Bus wire format, as much of it as desktop notifications need: basic types, strings,
 * arrays, structs, dict entries and variants. Ganger writes little-endian and reads either.
 * https://dbus.freedesktop.org/doc/dbus-specification.html#message-protocol-marshaling
 */

export interface Variant {
  signature: string;
  value: DbusValue;
}

export type DbusValue = number | bigint | boolean | string | Variant | DbusValue[];

export const MESSAGE_TYPE = {
  methodCall: 1,
  methodReturn: 2,
  error: 3,
  signal: 4,
} as const;

export const NO_REPLY_EXPECTED = 0x1;

const HEADER_FIELD = {
  path: 1,
  interface: 2,
  member: 3,
  errorName: 4,
  replySerial: 5,
  destination: 6,
  sender: 7,
  signature: 8,
} as const;

export interface DbusMessage {
  type: number;
  flags: number;
  serial: number;
  path?: string;
  interface?: string;
  member?: string;
  errorName?: string;
  replySerial?: number;
  destination?: string;
  sender?: string;
  signature?: string;
  body: DbusValue[];
}

/** Splits a signature into its complete types: "sa{sv}i" is ["s", "a{sv}", "i"]. */
export function splitSignature(signature: string): string[] {
  const types: string[] = [];
  let index = 0;
  while (index < signature.length) {
    const end = completeTypeEnd(signature, index);
    types.push(signature.slice(index, end));
    index = end;
  }
  return types;
}

function completeTypeEnd(signature: string, start: number): number {
  const code = signature[start];
  if (code === "a") return completeTypeEnd(signature, start + 1);
  if (code === "(" || code === "{") {
    const close = code === "(" ? ")" : "}";
    let index = start + 1;
    while (signature[index] !== close) {
      if (index >= signature.length) throw new Error(`Unclosed ${code} in ${signature}`);
      index = completeTypeEnd(signature, index);
    }
    return index + 1;
  }
  if (!code) throw new Error(`Empty type in ${signature}`);
  return start + 1;
}

function alignmentOf(type: string): number {
  switch (type[0]) {
    case "y":
    case "g":
    case "v":
      return 1;
    case "n":
    case "q":
      return 2;
    case "x":
    case "t":
    case "d":
    case "(":
    case "{":
      return 8;
    default:
      return 4;
  }
}

class Writer {
  private chunks: Buffer[] = [];
  /** Array lengths, known only once their elements are written: [offset, length]. */
  private lengths: Array<[number, number]> = [];
  length = 0;

  setLengthLater(offset: number, length: number): void {
    this.lengths.push([offset, length]);
  }

  align(boundary: number): void {
    const padding = (boundary - (this.length % boundary)) % boundary;
    if (padding > 0) this.push(Buffer.alloc(padding));
  }

  push(buffer: Buffer): void {
    this.chunks.push(buffer);
    this.length += buffer.length;
  }

  uint8(value: number): void {
    this.push(Buffer.from([value & 0xff]));
  }

  uint32(value: number): void {
    this.align(4);
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value >>> 0);
    this.push(buffer);
  }

  int32(value: number): void {
    this.align(4);
    const buffer = Buffer.alloc(4);
    buffer.writeInt32LE(value);
    this.push(buffer);
  }

  string(value: string): void {
    const bytes = Buffer.from(value, "utf8");
    this.uint32(bytes.length);
    this.push(bytes);
    this.uint8(0);
  }

  signature(value: string): void {
    const bytes = Buffer.from(value, "ascii");
    this.uint8(bytes.length);
    this.push(bytes);
    this.uint8(0);
  }

  toBuffer(): Buffer {
    const buffer = Buffer.concat(this.chunks, this.length);
    for (const [offset, length] of this.lengths) buffer.writeUInt32LE(length, offset);
    return buffer;
  }
}

function writeValue(writer: Writer, type: string, value: DbusValue): void {
  switch (type[0]) {
    case "y":
      writer.uint8(Number(value));
      return;
    case "b":
      writer.uint32(value ? 1 : 0);
      return;
    case "i":
      writer.int32(Number(value));
      return;
    case "u":
      writer.uint32(Number(value));
      return;
    case "s":
    case "o":
      writer.string(String(value));
      return;
    case "g":
      writer.signature(String(value));
      return;
    case "v": {
      const variant = value as Variant;
      writer.signature(variant.signature);
      writeValue(writer, variant.signature, variant.value);
      return;
    }
    case "a":
      writeArray(writer, type.slice(1), value as DbusValue[]);
      return;
    case "(":
    case "{": {
      writer.align(8);
      const members = splitSignature(type.slice(1, -1));
      const values = value as DbusValue[];
      members.forEach((member, index) => writeValue(writer, member, values[index]));
      return;
    }
    default:
      throw new Error(`Ganger does not write D-Bus type ${type}`);
  }
}

function writeArray(writer: Writer, elementType: string, values: DbusValue[]): void {
  writer.uint32(0);
  const lengthAt = writer.length - 4;
  writer.align(alignmentOf(elementType));
  const start = writer.length;
  for (const value of values) writeValue(writer, elementType, value);
  writer.setLengthLater(lengthAt, writer.length - start);
}

export function marshalBody(signature: string, body: readonly DbusValue[]): Buffer {
  const writer = new Writer();
  splitSignature(signature).forEach((type, index) => writeValue(writer, type, body[index]));
  return writer.toBuffer();
}

export function marshalMessage(
  message: Omit<DbusMessage, "body"> & { body?: DbusValue[] },
): Buffer {
  const signature = message.signature ?? "";
  const body = signature ? marshalBody(signature, message.body ?? []) : Buffer.alloc(0);
  const fields: DbusValue[] = [];
  const field = (code: number, type: string, value: string | number | undefined) => {
    if (value !== undefined) fields.push([code, { signature: type, value }]);
  };
  field(HEADER_FIELD.path, "o", message.path);
  field(HEADER_FIELD.interface, "s", message.interface);
  field(HEADER_FIELD.member, "s", message.member);
  field(HEADER_FIELD.errorName, "s", message.errorName);
  field(HEADER_FIELD.replySerial, "u", message.replySerial);
  field(HEADER_FIELD.destination, "s", message.destination);
  field(HEADER_FIELD.sender, "s", message.sender);
  if (signature) field(HEADER_FIELD.signature, "g", signature);

  const writer = new Writer();
  writer.uint8("l".charCodeAt(0));
  writer.uint8(message.type);
  writer.uint8(message.flags);
  writer.uint8(1);
  writer.uint32(body.length);
  writer.uint32(message.serial);
  writeArray(writer, "(yv)", fields);
  writer.align(8);
  return Buffer.concat([writer.toBuffer(), body]);
}

class Reader {
  offset: number;

  constructor(
    private readonly buffer: Buffer,
    private readonly littleEndian: boolean,
    private readonly base: number,
    start: number,
  ) {
    this.offset = start;
  }

  align(boundary: number): void {
    const relative = this.offset - this.base;
    this.offset += (boundary - (relative % boundary)) % boundary;
  }

  uint8(): number {
    return this.buffer.readUInt8(this.offset++);
  }

  uint16(): number {
    this.align(2);
    const value = this.littleEndian
      ? this.buffer.readUInt16LE(this.offset)
      : this.buffer.readUInt16BE(this.offset);
    this.offset += 2;
    return value;
  }

  uint32(): number {
    this.align(4);
    const value = this.littleEndian
      ? this.buffer.readUInt32LE(this.offset)
      : this.buffer.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  int32(): number {
    this.align(4);
    const value = this.littleEndian
      ? this.buffer.readInt32LE(this.offset)
      : this.buffer.readInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  bigint64(signed: boolean): bigint {
    this.align(8);
    let value: bigint;
    if (signed) {
      value = this.littleEndian
        ? this.buffer.readBigInt64LE(this.offset)
        : this.buffer.readBigInt64BE(this.offset);
    } else {
      value = this.littleEndian
        ? this.buffer.readBigUInt64LE(this.offset)
        : this.buffer.readBigUInt64BE(this.offset);
    }
    this.offset += 8;
    return value;
  }

  double(): number {
    this.align(8);
    const value = this.littleEndian
      ? this.buffer.readDoubleLE(this.offset)
      : this.buffer.readDoubleBE(this.offset);
    this.offset += 8;
    return value;
  }

  string(): string {
    const length = this.uint32();
    const value = this.buffer.toString("utf8", this.offset, this.offset + length);
    this.offset += length + 1;
    return value;
  }

  signature(): string {
    const length = this.uint8();
    const value = this.buffer.toString("ascii", this.offset, this.offset + length);
    this.offset += length + 1;
    return value;
  }
}

function readValue(reader: Reader, type: string): DbusValue {
  switch (type[0]) {
    case "y":
      return reader.uint8();
    case "b":
      return reader.uint32() !== 0;
    case "n": {
      const value = reader.uint16();
      return value > 0x7fff ? value - 0x10000 : value;
    }
    case "q":
      return reader.uint16();
    case "i":
      return reader.int32();
    case "u":
    case "h":
      return reader.uint32();
    case "x":
      return reader.bigint64(true);
    case "t":
      return reader.bigint64(false);
    case "d":
      return reader.double();
    case "s":
    case "o":
      return reader.string();
    case "g":
      return reader.signature();
    case "v": {
      const signature = reader.signature();
      return { signature, value: readValue(reader, signature) };
    }
    case "a": {
      const byteLength = reader.uint32();
      const elementType = type.slice(1);
      reader.align(alignmentOf(elementType));
      const end = reader.offset + byteLength;
      const values: DbusValue[] = [];
      while (reader.offset < end) values.push(readValue(reader, elementType));
      return values;
    }
    case "(":
    case "{": {
      reader.align(8);
      return splitSignature(type.slice(1, -1)).map((member) => readValue(reader, member));
    }
    default:
      throw new Error(`Ganger does not read D-Bus type ${type}`);
  }
}

/**
 * Reads one message from the start of `buffer`, or returns null when the buffer does not hold a
 * whole message yet. `size` is how many bytes the message took.
 */
export function unmarshalMessage(buffer: Buffer): { message: DbusMessage; size: number } | null {
  if (buffer.length < 16) return null;
  const littleEndian = buffer[0] === "l".charCodeAt(0);
  const peek = new Reader(buffer, littleEndian, 0, 4);
  const bodyLength = peek.uint32();
  peek.uint32();
  const fieldsLength = peek.uint32();
  const headerEnd = 16 + fieldsLength;
  const bodyStart = headerEnd + ((8 - (headerEnd % 8)) % 8);
  const size = bodyStart + bodyLength;
  if (buffer.length < size) return null;

  const reader = new Reader(buffer, littleEndian, 0, 1);
  const type = reader.uint8();
  const flags = reader.uint8();
  reader.uint8();
  reader.uint32();
  const serial = reader.uint32();
  const fields = readValue(reader, "a(yv)") as Array<[number, Variant]>;
  const message: DbusMessage = { type, flags, serial, body: [] };
  for (const [code, variant] of fields) {
    const value = variant.value;
    if (code === HEADER_FIELD.path) message.path = String(value);
    else if (code === HEADER_FIELD.interface) message.interface = String(value);
    else if (code === HEADER_FIELD.member) message.member = String(value);
    else if (code === HEADER_FIELD.errorName) message.errorName = String(value);
    else if (code === HEADER_FIELD.replySerial) message.replySerial = Number(value);
    else if (code === HEADER_FIELD.destination) message.destination = String(value);
    else if (code === HEADER_FIELD.sender) message.sender = String(value);
    else if (code === HEADER_FIELD.signature) message.signature = String(value);
  }
  if (message.signature) {
    const bodyReader = new Reader(buffer, littleEndian, bodyStart, bodyStart);
    message.body = splitSignature(message.signature).map((member) => readValue(bodyReader, member));
  }
  return { message, size };
}
