# speedcontrol-tweetr
Post to Bluesky right from your NodeCG dashboard!

![License](https://img.shields.io/github/license/bsgmarathon/speedcontrol-tweetr?label=License)
[![Discord](https://img.shields.io/badge/-Join%20the%20Discord!-brightgreen?label=&logo=discord&logoColor=ffffff&color=7389D8&labelColor=6A7EC2)](https://bsgmarathon.com/discord)

## About
*This is a bundle for [NodeCG](https://github.com/nodecg/nodecg); if you do not understand what that is, we advise you read their website first for more information.*

speedcontrol-tweetr is a bundle for NodeCG to allow users to schedule and post to Bluesky without actually logging into the website. This bundle is meant for speedrunning marathons, therefore it includes all the features one might need to pull off an online marathon. Gone are the days where you need to manually schedule posts for your marathon!

### Modifications
This version of tweetr is different from [Nic's version](https://github.com/nicnacnic/speedcontrol-tweetr). The main difference is that it is written in typescript and is built on top of zonton's template.
It posts to Bluesky instead of Twitter, and can post once the layouts transition to the game scene.

### Features
- Post to Bluesky directly from the dashboard, without having to login to the website!
- Schedule posts based on the active run, or send them instantly
- Include an image in your posts
- Enable and disable auto posting
- See per run whether the post went out, and why not if it failed
- Dry run, offline mode and a check of all posts, so you can test without posting
- Integration with esa-layouts / bingothon-layouts
- Import and export posts as CSV
- Based on the [Vue template](https://github.com/zoton2/nodecg-vue-ts-template)

## Requirements
- [NodeCG](https://github.com/nodecg/nodecg)
- [NodeCG Speedcontrol](https://github.com/speedcontrol/nodecg-speedcontrol)


## Installation
To install, navigate to your root NodeCG directory and run the following command.

```
cd bundles
git clone https://github.com/bsgmarathon/speedcontrol-tweetr.git --branch build
cd speedcontrol-tweetr
npm install --production
```

After the installation completes, create a config file by running `nodecg defaultconfig speedcontrol-tweetr`.

**NOTE:** You most likely want to turn `useEsaLayouts` off in the config

Fill in `bluesky.identifier` (the handle of the account) and `bluesky.password` in `cfg/speedcontrol-tweetr.json`. Preferably use an app password (Bluesky settings > Privacy and security > App passwords) instead of the account password. The Tweetr panel shows whether the login worked.

## Usage
Once the bundle is configured properly, usage is pretty simple. On first load, the bundle should automatically retrieve all runs and load them into the bundle. To edit a post, select your game in the dropdown and press `Edit`. There is a 300 character limit. Use `!lastRunTime` to insert the final time of the previous run.

For media, upload images through NodeCG's asset tab (category "Tweet Media"), located in the top-right, then select the file in the edit dialog. Supported formats are png, jpg, webp and gif, up to 2 MB (Bluesky's limit).

To enable auto posting, press the button in the Settings tab of the NodeCG dashboard. Countdown time specifies how long you have to cancel the post, 60 seconds is recommended. Once you switch runs (or the layouts transition to the game scene with `useEsaLayouts`), the button will show a countdown. You can either cancel it (you can always post it later!), or wait for the countdown to finish. Runs that were already posted are not posted again automatically.

If a post fails, the Tweetr panel shows a notification with the reason, the run gets a red mark in the dropdown and the button changes to `Retry post`.

## Testing without posting

There are three ways to check things before the marathon, none of them publish anything:

- **Check all posts** (Settings panel): goes through every run and lists problems: missing text, posts over 300 characters, `!lastRunTime` on the first run, missing or too large media, `@mentions` that don't exist on Bluesky, and whether the Bluesky login works.
- **Dry run** (Settings panel switch): the whole flow runs for real, including the auto post countdown, the Bluesky login, the media upload and mention lookups, but the post itself is never created. A successful test shows as "Dry run OK (not published)". Tests never overwrite a run that was really posted. A banner in the Tweetr panel shows while it's on. Uploaded media isn't visible to anyone, and Bluesky removes it again because it's never attached to a post.
- **Offline mode** (`"offlineMode": true` in the config): like a dry run, but nothing talks to Bluesky at all and no credentials are needed. Only the local checks (text, media files, placeholders) run.

## Standalone usage

If you would like your social media team to use Tweetr, but don't want them to be confused by the full dashboard, you can always pop out Tweetr to a standalone window. To do this, press the new window button in Tweetr's panel, this should pop out the window into a new tab. Alternatively, you can also use this link: `http://<your_ip>:9090/bundles/speedcontrol-tweetr/dashboard/tweetr.html?standalone=true`. Everything but the edit dialog works (this is a limitation with NodeCG).

**Security note:** Anyone who has access to Tweetr by default has access to your entire NodeCG instance, as NodeCG does not have user-level permissions and only supports a simple yes/no authentication state (if login security is enabled). Securing your NodeCG production instance is outside the scope of this bundle, please see the [official documentation on Security & Authentication](https://www.nodecg.dev/docs/security/).

# Importing/Exporting Posts
To make life easier when you are trying to set up many posts at once, you can import a .csv file with your post data.

1. Load all your runs into NodeCG.
2. Export your posts by pressing the **Export CSV** button in the Settings tab in NodeCG.
3. Load the .csv file into your favorite sheets software and edit away!

When you're done, export your file as a .csv and import it back into Tweetr with the **Import CSV** button. The columns `Run`, `Category` and `Post` are required, `ID` and `MediaFilename` are optional. Rows are matched to runs by `ID` first, then by run and category name. After the import, the Settings panel lists any rows that could not be matched.

At the moment, media is not automatically uploaded, so make sure to manually upload all your media through the dashboard and select the appropriate file for each post.

## Contributing
There is a lot of inefficient code in this bundle. If you can optimize the code, or add new features, submit a pull request! Before you do, please make sure to **test your code**.

Bugs or glitches should first be checked against the list of [known bugs](https://github.com/bsgmarathon/speedcontrol-tweetr/wiki), then by creating an issue in the [issue tracker](https://github.com/bsgmarathon/speedcontrol-tweetr/issues). Suggestions are always welcome!

If you're having issues or just want to chat, bsg can be reached on our [Discord](https://bsgmarathon.com/discord) server.

## License
MIT License
