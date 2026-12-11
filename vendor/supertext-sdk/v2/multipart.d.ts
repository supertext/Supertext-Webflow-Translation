/** multipart/form-data with exact control over the file part's Content-Type (see ../v1/multipart.ts). */
export interface MultipartFile {
    filename: string;
    contentType: string;
    content: string | Uint8Array;
}
export interface MultipartBody {
    body: ArrayBuffer;
    contentType: string;
}
/** Fields in order, then the file part `file`. A quote or line break in the file name is replaced by `_`. */
export declare function encodeMultipart(fields: readonly (readonly [string, string])[], file: MultipartFile, boundary?: string): MultipartBody;
/** The Content-Type for a file name's extension (the formats the API takes); else application/octet-stream. */
export declare function contentTypeFor(filename: string): string;
