# ClipStream - COM769 CW2

Scalable, cloud-native short-video sharing app on Azure.
Node/Express API + static HTML frontend, Blob Storage (videos), Cosmos DB (metadata),
Event Grid + Azure Function (processing), Azure AI Language (comment sentiment),
JWT auth, GitHub Actions CI/CD with staging-slot swap.

## 1. Create Azure resources (Azure CLI, or do the same in the Portal)
Pick your own unique names. Use free/low tiers.

    az group create -n clipstream-rg -l uksouth
    az storage account create -n <storageName> -g clipstream-rg -l uksouth --sku Standard_LRS
    az cosmosdb create -n <cosmosName> -g clipstream-rg --enable-free-tier true
    az appservice plan create -n clipstream-plan -g clipstream-rg --sku S1 --is-linux
    az webapp create -n <appName> -g clipstream-rg -p clipstream-plan --runtime "NODE:20-lts"
    az webapp deployment slot create -n <appName> -g clipstream-rg --slot staging

(Deployment slots and autoscale need Standard tier or above, e.g. S1. Delete the group when finished to stop charges.)

## 2. Storage CORS (needed for direct browser upload)
Portal > Storage account > Resource sharing (CORS) > Blob service: allowed origins `*` (or your app URL),
methods `PUT, GET, OPTIONS`, allowed headers `*`, exposed headers `*`, max age 3600.

## 3. App settings (Portal > App Service > Environment variables), for BOTH production and staging slot
STORAGE_ACCOUNT_NAME, STORAGE_ACCOUNT_KEY, STORAGE_CONTAINER=videos, COSMOS_ENDPOINT, COSMOS_KEY,
COSMOS_DB=clipstream, JWT_SECRET=<long random string>, optional LANGUAGE_ENDPOINT + LANGUAGE_KEY
(create a free "Language" resource in Azure AI Services).

## 4. Run locally
Without any Azure settings the app starts in **local mode**: users, videos and comments are kept in
`.localdata/db.json`, uploaded files in `.localdata/blobs/`, and videos are published straight away
(no Event Grid step). `/api/health` reports `"mode": "local"` or `"azure"`.

    npm install && npm test && npm start     # http://localhost:3000

To run against real Azure resources instead, fill in `.env` and load it (Node 20.6+):

    cp .env.example .env
    node --env-file=.env server.js

Local mode never starts on App Service: there, missing Azure settings stop the app at startup.

## 5. Event-driven processing (Function)
    cd function && npm install
    Create a Function App (Node 20, Consumption) and deploy this folder (func azure functionapp publish <funcName>)
    Add app settings COSMOS_ENDPOINT, COSMOS_KEY, COSMOS_DB
    Portal > Storage account > Events > + Event Subscription > Event Grid trigger > endpoint = Azure Function `processVideo`
    Filter to event type "Blob Created".

## 6. CI/CD
1. Push this repo to GitHub (branch `main`).
2. Create a service principal and add its JSON as repo secret `AZURE_CREDENTIALS`:
       az ad sp create-for-rbac --sdk-auth --role contributor --scopes /subscriptions/<subId>/resourceGroups/clipstream-rg
3. Edit APP_NAME and RESOURCE_GROUP at the top of `.github/workflows/deploy.yml`.
4. Every push to `main`: tests on Node 20 and 22 (unit + API integration + boot check) -> package `release.zip`
   -> deploy to staging slot -> smoke test (must report `"mode":"azure"`) -> swap to production -> verify production.
   Pull requests run the tests only; tests also run nightly (02:00 UTC) and can be started by hand ("Run workflow").

## 7. Autoscale and load test
App Service plan > Scale out > Custom autoscale: scale out when average CPU > 60% (min 1, max 4).
Run: `k6 run -e BASE=https://<appName>.azurewebsites.net loadtest.js`
Open `/api/health` and refresh it during the test: the `instance` value changes as new instances are added.
Screenshot k6 results and the autoscale/instance graph for slide 10.

## Honest scope notes
- Identity is JWT + bcrypt (not Entra ID). Transcription and content moderation are NOT implemented (listed as roadmap on the limitations slide).
- Videos play from short-lived SAS URLs. Add Front Door/CDN in front of the app for edge caching if you claim it in the demo.
