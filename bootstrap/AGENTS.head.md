<!-- cadence:seed-setup -->
# Project setup

Follow only the setup described here; do not infer additional roles, authority
or project-specific knowledge. Read runtime requirements and dependency versions
from `package.json`, then install its dependencies with `npm install --include=dev`.
Preserve project files and authentication settings; never print credentials.

Then run the `plant` skill. If `/plant` is not available in this host, find the
skill named `plant` among the installed dependencies and follow its SKILL.md.
Use installed packages, not upstream source checkouts. If installation or skill
lookup fails, report the failure instead of inventing setup instructions.
<!-- /cadence:seed-setup -->
