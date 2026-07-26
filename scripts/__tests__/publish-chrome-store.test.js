const { readCredentials, getAccessToken, uploadPackage, publishItem, parseArgs } = require('../publish-chrome-store');

const ENV = {
  CHROME_CLIENT_ID: 'id',
  CHROME_CLIENT_SECRET: 'secret',
  CHROME_REFRESH_TOKEN: 'refresh',
  CHROME_EXTENSION_ID: 'abcdef',
};

const jsonResponse = (body, ok = true, status = 200) => ({
  ok,
  status,
  json: async () => body,
});

describe('parseArgs', () => {
  test('defaults to the public track and a live run', () => {
    expect(parseArgs(['--zip', 'a.zip'])).toEqual({ zip: 'a.zip', target: 'default', dryRun: false });
  });

  test('reads target and dry-run flags', () => {
    expect(parseArgs(['--zip', 'a.zip', '--target', 'trustedTesters', '--dry-run'])).toEqual({
      zip: 'a.zip',
      target: 'trustedTesters',
      dryRun: true,
    });
  });
});

describe('readCredentials', () => {
  test('returns credentials when all env vars are set', () => {
    expect(readCredentials(ENV)).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh',
      extensionId: 'abcdef',
    });
  });

  test('names every missing variable at once', () => {
    expect(() => readCredentials({ CHROME_CLIENT_ID: 'id' })).toThrow(
      /CHROME_CLIENT_SECRET, CHROME_REFRESH_TOKEN, CHROME_EXTENSION_ID/
    );
  });
});

describe('getAccessToken', () => {
  test('exchanges a refresh token', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ access_token: 'token-123' }));
    const token = await getAccessToken(readCredentials(ENV), fetchImpl);
    expect(token).toBe('token-123');

    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toContain('oauth2');
    expect(options.body.get('grant_type')).toBe('refresh_token');
  });

  test('explains an invalid_grant without leaking the credential', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'invalid_grant', error_description: 'Token has been expired' }, false, 400));
    await expect(getAccessToken(readCredentials(ENV), fetchImpl)).rejects.toThrow(/invalid_grant.*expired/s);
    await expect(getAccessToken(readCredentials(ENV), fetchImpl)).rejects.not.toThrow(/refresh$/);
  });
});

describe('uploadPackage', () => {
  const zipPath = require('path').join(__dirname, 'fixture.zip');

  beforeAll(() => require('fs').writeFileSync(zipPath, Buffer.from('PKfixture')));
  afterAll(() => require('fs').unlinkSync(zipPath));

  test('sends the zip with a bearer token', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ uploadState: 'SUCCESS' }));
    const result = await uploadPackage({ accessToken: 't', extensionId: 'abc', zipPath }, fetchImpl);
    expect(result.uploadState).toBe('SUCCESS');

    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toContain('/upload/chromewebstore/v1.1/items/abc');
    expect(options.headers.Authorization).toBe('Bearer t');
    expect(options.method).toBe('PUT');
  });

  test('treats an HTTP 200 with uploadState FAILURE as an error', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse({
        uploadState: 'FAILURE',
        itemError: [{ error_code: 'ITEM_NOT_UPDATABLE', error_detail: 'Item is in review' }],
      })
    );
    await expect(uploadPackage({ accessToken: 't', extensionId: 'abc', zipPath }, fetchImpl)).rejects.toThrow(
      /ITEM_NOT_UPDATABLE: Item is in review/
    );
  });
});

describe('publishItem', () => {
  test('publishes to the requested track', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ status: ['OK'] }));
    const result = await publishItem({ accessToken: 't', extensionId: 'abc', target: 'trustedTesters' }, fetchImpl);
    expect(result.status).toEqual(['OK']);
    expect(fetchImpl.mock.calls[0][0]).toContain('publishTarget=trustedTesters');
  });

  test('throws on a non-2xx response', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ error: 'forbidden' }, false, 403));
    await expect(publishItem({ accessToken: 't', extensionId: 'abc', target: 'default' }, fetchImpl)).rejects.toThrow(/403/);
  });
});
