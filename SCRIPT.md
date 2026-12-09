# ClipStream - 5 minute demo narration (about 640 words, ~130 words/min)
Practise with a timer. Aim for 4:40 so you finish under 5:00. Words in [brackets] are actions, not speech.

## 0:00 - 0:40  Intro (slides 0-3 flash by, then show architecture slide)
"Hello, I'm [name], student number [B number]. This is ClipStream, a TikTok-style video sharing platform that I built and deployed on Microsoft Azure for COM769. Video platforms are hard to scale because uploads are large, traffic is spiky, and processing is heavy. So my design keeps the API stateless, sends video bytes straight to Blob Storage, stores metadata in Cosmos DB, and uses events and functions for background work. [Point at the architecture diagram.]"

## 0:40 - 1:40  Live app: sign in, upload, feed
"This is the live site on Azure App Service. [Show URL.] I'll register a new user. [Register.] Passwords are hashed with bcrypt and I get a signed JWT. Now I'll upload a video. [Choose file, add title, click Upload.] Notice the API doesn't receive the video. It only returns a short-lived SAS URL, and the browser uploads directly to Blob Storage. That keeps the web servers free to handle other users. The video now appears in the feed. [Play it, click Like.]"

## 1:40 - 2:40  Backend activity in the Portal
"Now the backend. [Open Storage account > Containers > videos.] Here is the blob that just arrived. [Open Cosmos DB > Data Explorer > videos.] Here is its metadata document. Its status started as 'uploaded'. [Open Function App > Monitor / Logs.] The blob-created event went through Event Grid and triggered my Azure Function, which logged the file size and marked the video as published. [Refresh the Cosmos document.] You can see the status is now 'published'. This is the event-driven, competing-consumers pattern: processing scales with uploads, and the user never waits."

## 2:40 - 3:20  Advanced feature: sentiment
"My second advanced feature is sentiment analysis. [Post a comment: 'I love this video, awesome!'] The API sends the comment to Azure AI Language, and the result is stored with the comment. It's tagged positive. [Post a negative comment.] And this one is tagged negative. This could drive engagement scores or moderation queues."

## 3:20 - 4:10  Scalability: autoscale and load test
"To test scalability I ran a k6 load test that ramps up to 200 virtual users. [Show k6 output.] The autoscale rule adds instances when CPU passes 60 percent. [Show App Service scale-out graph / instance count.] The health endpoint reports which instance served each request, and it changes as the app scales out. [Open /api/health in a tab and refresh it a few times.] My results were [read YOUR real numbers: p95 latency, requests per second, max instances]. The main limitation is a single region, which I address in the roadmap."

## 4:10 - 4:45  CI/CD and conclusion
"Finally, delivery. [Show GitHub Actions.] Every push runs automated tests, deploys to a staging slot, runs a smoke test, then swaps to production with zero downtime. [Show a recent green run.] In summary, ClipStream uses autoscaled PaaS compute, offloaded media storage, a partitioned NoSQL database, event-driven processing, AI sentiment analysis, and an automated CI/CD pipeline. Next steps are multi-region failover, adaptive streaming, content moderation and transcription. Thank you."

## Before recording
- Have a small (under 20 MB) test video ready, and the Portal tabs already open and logged in.
- Pre-run the load test once so you know the numbers; read only numbers you really measured.
- Zoom the browser to 125% so text is readable in the recording.
