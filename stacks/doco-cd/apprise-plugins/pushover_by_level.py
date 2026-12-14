# pyright: reportMissingImports=false
# (apprise is only installed in the caronc/apprise container that loads this file)
"""Apprise plugin: Pushover with the priority picked from the notification type.

doco-cd sends every notification to the same Apprise URLs and only varies the
notification type, while Apprise's own pover:// URL has a fixed priority. This
plugin handles poverlevel://<user_key>@<app_token> and forwards each message to
Pushover with the priority for its type.
"""

from apprise import Apprise, NotifyType
from apprise.decorators import notify

# Apprise names for Pushover priorities: moderate = -1 (quiet, no sound),
# normal = 0, high = 1 (bypasses quiet hours, highlighted in red).
PRIORITY = {
    NotifyType.INFO: "moderate",
    NotifyType.SUCCESS: "normal",
    NotifyType.WARNING: "normal",
    NotifyType.FAILURE: "high",
}


@notify(on="poverlevel", name="Pushover, priority by notification type")
def pushover_by_level(body, title, notify_type, meta, *args, **kwargs):
    user_key, app_token = meta.get("user"), meta.get("host")
    if not user_key or not app_token:
        return False

    priority = PRIORITY.get(notify_type, "normal")
    pushover = Apprise()
    pushover.add(f"pover://{user_key}@{app_token}/?priority={priority}")
    return pushover.notify(body=body, title=title, notify_type=notify_type)
