# Drupal Canvas OAuth

[OAuth 2](https://oauth.net/2) authentication for the external HTTP API of [Drupal Canvas](drupal.org/project/canvas),
currently covering endpoints for working with JavaScript/code components, brand kit and content pages.

## 1. Requirements

* [Simple OAuth module](https://www.drupal.org/project/simple_oauth) (>=6.1.0)

## 2. Setup

### 2.0. Quick setup with Drush

Everything in section 2 is automated by one command in the Canvas module:

```
$ composer require drupal/simple_oauth:^6
$ drush canvas:setup-code-components
```

It installs this module, generates the signing keys outside the docroot and
points Simple OAuth at them, creates the consumer `canvas login` authenticates
against, grants the account that will log in the permissions the requested
scopes resolve to, and finishes by printing the exact CLI commands to run,
filled in with this site's URL and the client ID it just created.

It prompts only for what it cannot default, so pressing Enter through it works.
Add `--no-interaction` to accept every default unattended, and `--ci` to also
create a confidential `client_credentials` client and print its secret once.
Every step no-ops when its outcome already exists, so re-running it after a
failure resumes where it stopped.

Run `drush canvas:setup-code-components --help` for the full list of options.

The rest of this section describes the same setup by hand, for sites that need
to deviate from it.

### 2.1. Installation

Install the module; make sure [Simple OAuth (>=6.1.0)](https://www.drupal.org/project/simple_oauth) is already
installed, or is available for installation (i.e., after running `composer require drupal/simple_oauth:^6.1.0`).

### 2.2. Configuration

#### 2.2.1. Encryption keys

You need to generate an RSA key pair. This is required by the Simple OAuth module to encrypt tokens.

Example:

```
$ openssl genrsa -out private.key 2048
$ openssl rsa -in private.key -pubout > public.key
```

1. Store the keys at a secure location on your server, outside of your document root. This matters: the example above
   writes them into the current directory, and a key pair that ends up somewhere like `sites/default/files` is
   downloadable. Simple OAuth writes a deny-all `.htaccess` beside the keys, which nginx never reads.
1. Check that nothing under the document root leads back to that location. Being outside the document root is not the
   same as being unreachable from it: a symlink under the document root pointing at the key directory serves the
   private key just as well. `drush canvas:setup-code-components` checks this for you and names the URL that would
   serve the key.
1. Configure the path to your keys at `/admin/config/people/simple_oauth`.

#### 2.2.2. Client

To interact with the API endpoints, you need a representation of a client. A client can request an access token with
certain scopes for authorization. (See the section "3. OAuth 2 scopes" below.) It's recommended to create separate
clients for different use cases, e.g., a CLI tool running in a development environment, or a script running on CI.

##### Automatic setup (recommended)

Canvas OAuth includes a recipe that can perform the setup. Apply it at the command line:
```shell
dr recipe modules/contrib/canvas/modules/canvas_oauth/recipes/cli_setup
```

##### Manual setup

_Note: The Simple OAuth module uses the terms "client" and "consumer" interchangeably._

1. Visit `/admin/config/services/consumer`. Create a new client, or edit an existing one.
2. Enter or make note of your client ID.
3. If this is a new client, or if you're not aware of the client secret, enter a new one. Be sure to make note of it in
   a secure place.
4. Enable the [Client Credentials grant type](https://oauth.net/2/grant-types/client-credentials/). Canvas OAuth ships
   configuration and tests for this grant type.
  1. Select scopes that this client will be able to request. (See the section "3. OAuth 2 scopes" below.) For example,
     select `canvas:js_component` to give full access to working with code components, `canvas:asset_library` for global CSS
     and JS asset libraries, and `canvas:brand_kit` for Brand Kit data such as fonts.
     For working with pages, add the `canvas:page:*` scopes as needed.
  2. Configure a user who will be used as the author of actions made by this client. Two important notes:
    1. Do not use the anonymous user. Certain Canvas API endpoints require an authenticated user through an access checker,
       which will specifically look at the configured user here.
    2. Whatever user is configured here, the permissions that belong to the user's role(s) will be ignored for
       authorization.
5. Ensure you check the "Is Confidential?" checkbox.
6. Configure the access token expiration time. OAuth 2 client libraries usually handle the expiration and request new
   tokens as often as needed. Set the expiration time based on your security requirements. Shorter times (15-60 minutes)
   provide better security, while longer times (several hours) reduce the frequency of new access token requests.

### 2.3. Interactive login with `canvas login`

`canvas login` uses the [Authorization Code grant with PKCE](https://oauth.net/2/pkce/), which
produces a token tied to the Drupal user who logs in through the browser — as opposed to
`client_credentials`, which uses a service account. This is the recommended flow for site
administrators who want CLI operations to run through a developer's own Drupal user.

To approve the CLI's authorization request in the browser, your Drupal account needs the
Simple OAuth permission **Grant OAuth2 codes**.

#### Automatic setup (recommended)

Canvas OAuth includes a recipe that can perform the setup. Apply it at the command line:

```shell
dr recipe modules/contrib/canvas/modules/canvas_oauth/recipes/cli_setup
```

The recipe creates the `cli-login` consumer with token refresh and sets the scopes provided by
`canvas_oauth` as defaults.
By default, access tokens expire after 5 minutes and refresh tokens after 8 hours.
To change either lifetime, go to `/admin/config/services/consumer` and edit the `cli-login` consumer.

Pass the client ID when you log in.

```bash
npx canvas login --site-url https://example.com --client-id cli-login
```

Use `--scope` with a space-separated list of scopes to choose what the CLI requests.
Pass `--scope ""` to use the consumer's default Authorization Code scopes.

#### Manual setup for interactive login

You can reuse an existing consumer or create a dedicated one. The key differences from the
`client_credentials` setup are:

1. Visit `/admin/config/services/consumer`. Create a new client, or edit an existing one.
2. Note the **Client ID** — you will pass it to `canvas login --client-id`.
3. Enable the **Authorization Code** and **Refresh Token** grant types.
4. Add `http://localhost:4444/callback` as a **Redirect URI**. This is where the CLI's temporary
   callback server listens after you authorize in the browser. If you use a different port with
   `--port`, register that port instead (e.g. `http://localhost:8888/callback`).
5. Check **Use PKCE?** and leave **Is Confidential?** unchecked. PKCE public clients do not use a client secret.
6. The **User** field is not needed — the token is issued for the authenticated browser user, not a
   service account.
7. Select the consumer's default scopes under **Authorization Code**. See [OAuth 2 scopes](#3-oauth-2-scopes).

After saving, run:

```bash
npx canvas login --site-url https://example.com --client-id YOUR-CLIENT-ID
```

The CLI opens your browser, waits for you to log in, then stores the access and refresh tokens in
`~/.config/drupal-canvas/oauth.json` keyed by site URL. Subsequent `canvas push` and `canvas pull` commands use
the stored token automatically — no `CANVAS_CLIENT_ID` or `CANVAS_CLIENT_SECRET` needed.

### 2.4. Testing your setup (client_credentials)

After following the steps above, you can request an access token. In the example below, the Drupal site has the base URL
of `https://canvas.ddev.site`, a client is configured with the client ID, `cli`, and with the client secret, `secret`. The
`canvas:js_component` scope is requested.

```
curl -X POST https://canvas.ddev.site/oauth/token \
  -d "grant_type=client_credentials&client_id=cli&client_secret=secret&scope=canvas:js_component"
```

The response will return the access token, which can be used with a request, e.g.:

```
curl  https://canvas.ddev.site/canvas/api/v0/config/js_component \
  -H "Authorization: Bearer YOUR-ACCESS-TOKEN"
```

## 3. OAuth 2 scopes

The Simple OAuth module allows various ways of defining OAuth 2 scopes through its concept of scope providers. However,
there can only be a single active scope provider selected for a Drupal site using Simple OAuth. Choosing **dynamic
scopes** is the easiest, and probably the most widespread approach, as it makes use of a config entity, and manages the
scopes via a UI. Therefore, this is how Canvas OAuth provides a set of default OAuth 2 scopes.

The following scopes are created as dynamic scopes (stored as config entities) upon installing the module:

| Scope                                | Permission                   |
|--------------------------------------|------------------------------|
| `canvas:js_component`                | `administer code components` |
| `canvas:asset_library`               | `administer code components` |
| `canvas:brand_kit`                   | `administer brand kit`       |
| `canvas:page:read`                   | `access content`             |
| `canvas:page:create`                 | `create canvas_page`         |
| `canvas:page:edit`                   | `edit canvas_page`           |
| `canvas:page:delete`                 | `delete canvas_page`         |
| `canvas:media:view`                  | `view media`                 |
| `canvas:media:{media_type_id}:create`| `create {media_type_id} media`|

The media scopes are created dynamically for each media type that uses the `image` source plugin.
For example, if an `image` media type exists, a `canvas:media:image:create` scope with the
`create image media` permission will be created automatically on module installation and via post
updates.

Canvas scopes support Client Credentials, Authorization Code, and Refresh Token by default. If you manage scopes
manually, enable Authorization Code and Refresh Token on the scopes requested by `canvas login`.

You can change this configuration, e.g., associate user roles instead of permissions, or simplify/merge scopes. Consider
this set of scopes as an initial batch that aims to balance simplicity with future-proofing for when Canvas ships more
granular permissions.

Also feel free to incorporate these into another scope provider: what's important is using the permission that matches
the resource, for example `administer code components` for code components and global asset libraries, and
`administer brand kit` for Brand Kit resources.

## 4. Supported endpoints

With `canvas_headless` enabled, `GET`, `POST`, and `DELETE` on
`/canvas/api/v0/headless/frontends` also support Canvas OAuth. Mutations require
`administer canvas headless frontends`; listing permits that permission or
`access canvas headless preview`. For interactive login, request the `canvas:headless:frontends`
scope or add it to the consumer's default Authorization Code scopes. See the
[headless OpenAPI contract](../canvas_headless/openapi.yml) and the
[CLI authentication instructions](../../packages/cli/README.md#headless-frontend-management).

→ See more details in [Canvas' OpenAPI spec](https://git.drupalcode.org/project/canvas/-/blob/1.x/openapi.yml).

| Method                   | Endpoint                                                |
|--------------------------|---------------------------------------------------------|
| `GET`, `POST`            | `/canvas/api/v0/config/js_component`                    |
| `GET`, `PATCH`, `DELETE` | `/canvas/api/v0/config/js_component/{configEntityId}`   |
| `GET`, `POST`            | `/canvas/api/v0/config/asset_library`                   |
| `GET`, `PATCH`, `DELETE` | `/canvas/api/v0/config/asset_library/{configEntityId}`  |
| `GET`, `POST`            | `/canvas/api/v0/config/brand_kit`                       |
| `GET`, `PATCH`, `DELETE` | `/canvas/api/v0/config/brand_kit/{configEntityId}`      |
| `GET`, `POST`            | `/canvas/api/v0/content/canvas_page`                    |
| `GET`                    | `/canvas/api/v0/content/canvas_page/by-uuid/{uuid}`     |
| `GET`, `PATCH`, `DELETE` | `/canvas/api/v0/content/canvas_page/{contentEntityId}`  |
| `POST`                   | `/canvas/api/v0/artifacts/upload`                       |
| `POST`                   | `/canvas/api/v0/media/{media_type}/upload`              |
| `GET`                    | `/canvas/api/v0/config/component`                       |
