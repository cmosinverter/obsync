/** One HTTP exchange. In Obsidian this is backed by requestUrl; in tests by fetch. */
export interface HttpRequest {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string | ArrayBuffer;
}

export interface HttpResponse {
	status: number;
	/** Header names in lower case. */
	headers: Record<string, string>;
	body: ArrayBuffer;
}

/** Must resolve for every HTTP status (no throwing on 4xx/5xx); reject only on network failure. */
export type Transport = (req: HttpRequest) => Promise<HttpResponse>;
