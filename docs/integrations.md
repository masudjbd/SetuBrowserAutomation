# Integrations

After an automation run completes, a **Share** row appears in the side panel. Click any integration button to post the run summary — including screenshots — to that destination.

Configure integrations in **Settings → Integrations**.

---

## Slack

Posts a formatted summary as a Slack message.

**Setup:**
1. In your Slack workspace go to **Apps → Incoming Webhooks → Add to Slack**
2. Choose a channel and click **Authorize**
3. Copy the webhook URL (starts with `https://hooks.slack.com/services/...`)
4. Paste it into Settings → Integrations → Slack → Webhook URL
5. Click **Test** to send a test message

**Notes:** Slack webhooks only accept text. Screenshots are described in the message but not attached as files. Use Discord or Trello if you need screenshot attachments.

---

## GitHub

Opens a GitHub issue with the run summary.

**Setup:**
1. Go to [github.com/settings/tokens](https://github.com/settings/tokens) and create a **classic token** with the `repo` scope
2. In Settings → Integrations → GitHub:
   - **Token**: paste your PAT
   - **Owner**: your GitHub username or org name
   - **Repo**: repository name (without the owner prefix)
3. Click **Test** to verify

Issues are created with the label `setu-automation`.

---

## Jira

Creates a Jira issue of type Task.

**Setup:**
1. Go to [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens) and create an API token
2. In Settings → Integrations → Jira:
   - **Email**: your Atlassian account email
   - **API Token**: the token you just created
   - **Site URL**: your Jira site URL, e.g. `https://yourcompany.atlassian.net`
   - **Project Key**: the project key, e.g. `ENG`
3. Click **Test**

---

## Notion

Creates a page in a Notion database.

**Setup:**
1. Go to [notion.so/my-integrations](https://www.notion.so/my-integrations) and create a new integration
2. Copy the **Internal Integration Token**
3. Open your target Notion database, click **...** → **Add connections** → select your integration
4. Copy the database ID from the URL: `notion.so/<workspace>/<DATABASE_ID>?v=...`
5. In Settings → Integrations → Notion:
   - **Token**: your integration token
   - **Database ID**: the database ID from step 4
6. Click **Test**

---

## Trello

Creates a Trello card with the run summary and screenshots as attachments.

**Setup:**
1. Get your API key from [trello.com/app-key](https://trello.com/app-key)
2. On that same page, click **Token** to generate a user token
3. Find your target list ID:
   - Open the board, add `.json` to the URL, search for your list name to find its `id`
4. In Settings → Integrations → Trello:
   - **API Key**: from step 1
   - **Token**: from step 2
   - **List ID**: from step 3
5. Click **Test**

---

## Asana

Creates an Asana task with screenshots as attachments.

**Setup:**
1. Go to [app.asana.com/0/my-apps](https://app.asana.com/0/my-apps) and create a **Personal Access Token**
2. Find your project ID from the project URL: `app.asana.com/0/<PROJECT_ID>/...`
3. In Settings → Integrations → Asana:
   - **Token**: your PAT
   - **Project ID**: from step 2
4. Click **Test**

---

## Linear

Files a Linear issue.

**Setup:**
1. Go to **Linear → Settings → API** and create a personal API key
2. Find your team key (the short prefix shown in issue IDs, e.g. `ENG`)
3. In Settings → Integrations → Linear:
   - **API Key**: your key
   - **Team Key**: e.g. `ENG`
4. Click **Test**

---

## ClickUp

Creates a ClickUp task.

**Setup:**
1. Go to **ClickUp → Settings → Apps** and generate a personal API token
2. Find your list ID from the list URL in ClickUp
3. In Settings → Integrations → ClickUp:
   - **Token**: your API token
   - **List ID**: from step 2
4. Click **Test**

---

## Microsoft Teams

Posts a message card to a Teams channel.

**Setup:**
1. In Teams, go to the target channel → **...** → **Connectors → Incoming Webhook → Configure**
2. Give it a name and copy the webhook URL
3. In Settings → Integrations → Teams → **Webhook URL**, paste the URL
4. Click **Test**

**Notes:** Teams webhooks only support text. Screenshots are referenced but not attached.

---

## Discord

Posts an embed with screenshots as file attachments (up to 8 files).

**Setup:**
1. In Discord, go to the target channel → **Edit Channel → Integrations → Webhooks → New Webhook**
2. Copy the webhook URL
3. In Settings → Integrations → Discord → **Webhook URL**, paste the URL
4. Click **Test**

---

## Custom Webhook

POSTs a JSON payload to any HTTPS endpoint.

**Setup:**
1. In Settings → Integrations → Custom Webhook:
   - **URL**: your endpoint (must be HTTPS)
   - **Auth Header** *(optional)*: value for the `Authorization` header, e.g. `Bearer mytoken`
   - **Label** *(optional)*: display name shown on the Share button
2. Click **Test**

**Payload format:**
```json
{
  "type": "setu.automation_run",
  "timestamp": "2025-05-17T10:00:00.000Z",
  "summary": "Task completed successfully...",
  "screenshots": ["data:image/png;base64,..."],
  "task": "Your original prompt",
  "reason": "Done reason from AI",
  "logs": ["step 1 ✅", "step 2 ✅"]
}
```
