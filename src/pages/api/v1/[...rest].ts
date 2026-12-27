import type { APIRoute } from 'astro';
import { problem } from '../../../server/api.ts';

/** Anything else under the API answers in the API's own error format, not with a web page. */
export const ALL: APIRoute = ({ request }) =>
  request.method === 'GET'
    ? problem(404, 'There is no endpoint at this address. See /developers for the list.')
    : problem(405, 'This API only answers GET requests.');
