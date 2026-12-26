// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { createServer } from 'node:http';

export const miniappAnswerPrompt = 'Explain miniapp-answer-229';
export const miniappCancelPrompt = 'Explain miniapp-cancel-229';
export const miniappModelCredential = 'isolated-miniapp-229-credential';
export const miniappToolCommand = "Write-Output 'miniapp-tool-output-229'";

/** A network peer for the real provider/task runtime, never a Miniapp IPC mock. */
export async function startMiniappModel() {
    const requests = [];
    const failures = [];
    const cancelledRequests = [];
    let cancellationObserved = false;
    const server = createServer(async (request, response) => {
        try {
            if (
                request.method !== 'POST' ||
                request.url !== '/v1/chat/completions' ||
                request.headers.authorization !== `Bearer ${miniappModelCredential}` ||
                requests.length >= 8
            )
                throw new Error('Unexpected fixture provider request');
            const chunks = [];
            let size = 0;
            for await (const chunk of request) {
                size += chunk.length;
                if (size > 1048576) throw new Error('Fixture provider request exceeds its bound');
                chunks.push(chunk);
            }
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            requests.push(body);
            const prompt = JSON.stringify(body.messages.filter((item) => item.role === 'user'));
            if (prompt.includes('Explain miniapp-lifetime-229')) {
                if (prompt.includes(' wait')) {
                    const requestIndex = requests.length - 1;
                    response.on('close', () => cancelledRequests.push(requestIndex));
                    response.writeHead(200, { 'content-type': 'text/event-stream' });
                    response.flushHeaders();
                } else {
                    response.writeHead(200, { 'content-type': 'text/event-stream' });
                    const chunk = (delta, finish_reason) => ({
                        id: 'miniapp-lifetime-229',
                        object: 'chat.completion.chunk',
                        created: 1,
                        model: 'miniapp-model-229',
                        choices: [{ index: 0, delta, finish_reason }],
                    });
                    response.end(
                        `data: ${JSON.stringify(chunk({ role: 'assistant', reasoning_content: 'Private lifetime reasoning 229', content: 'Final lifetime answer 229' }, null))}\n\ndata: ${JSON.stringify(chunk({}, 'stop'))}\n\ndata: [DONE]\n\n`
                    );
                }
                return;
            }
            if (prompt.includes(miniappCancelPrompt)) {
                response.on('close', () => {
                    cancellationObserved = true;
                });
                response.writeHead(200, { 'content-type': 'text/event-stream' });
                response.flushHeaders();
                return;
            }
            if (!prompt.includes(miniappAnswerPrompt))
                throw new Error('The fixture received an unrelated prompt');
            const toolResult = body.messages.find((item) => item.role === 'tool');
            let delta;
            if (toolResult) {
                if (!JSON.stringify(toolResult).includes('miniapp-tool-output-229'))
                    throw new Error('The approved native tool did not produce its output');
                delta = { role: 'assistant', content: 'Final answer 229' };
            } else {
                if (!body.tools?.some((tool) => tool.function?.name === 'builtin__bash'))
                    throw new Error('The actual task did not advertise its enabled tool');
                delta = {
                    role: 'assistant',
                    reasoning_content: 'Private fixture reasoning 229',
                    tool_calls: [
                        {
                            index: 0,
                            id: 'miniapp-tool-229',
                            type: 'function',
                            function: {
                                name: 'builtin__bash',
                                arguments: JSON.stringify({
                                    command: miniappToolCommand,
                                    reason: 'Print the isolated Miniapp acceptance marker.',
                                }),
                            },
                        },
                    ],
                };
            }
            const chunk = (value, finish) => ({
                id: 'miniapp-response-229',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'miniapp-model-229',
                choices: [{ index: 0, delta: value, finish_reason: finish }],
            });
            response.writeHead(200, { 'content-type': 'text/event-stream' });
            response.end(
                `data: ${JSON.stringify(chunk(delta, null))}\n\ndata: ${JSON.stringify(chunk({}, toolResult ? 'stop' : 'tool_calls'))}\n\ndata: [DONE]\n\n`
            );
        } catch (error) {
            failures.push(error instanceof Error ? error.message : 'Fixture provider failed');
            response.writeHead(400, { 'content-type': 'application/json' });
            response.end('{"error":{"message":"Miniapp acceptance fixture rejected request"}}');
        }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    return {
        endpoint: `http://127.0.0.1:${server.address().port}/v1`,
        requests,
        failures,
        cancelledRequests,
        get cancellationObserved() {
            return cancellationObserved;
        },
        close: () =>
            new Promise((resolve, reject) => {
                server.closeAllConnections();
                server.close((error) => (error ? reject(error) : resolve()));
            }),
    };
}
