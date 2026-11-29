"""Collaboration on a task: @mentions, followers, the activity feed."""
from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def _notes(client, headers):
    return client.get(f"{API}/notifications", headers=headers).json()["items"]


def test_mentions_followers_and_activity_feed(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "co1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    t = _task(client, admin, p, "Write the spec", responsible_user_ids=[b])
    me_c, me_d = _login(client, "c.co1@x.example"), _login(client, "d.co1@x.example")

    # c follows the task, and can stop
    f = client.put(f"{base}/follow/{t['id']}", json={"follow": True}, headers=me_c)
    assert f.status_code == 200 and f.json()["following"] is True and f.json()["count"] >= 1
    assert client.get(f"{base}/follow/{t['id']}", headers=me_c).json()["following"] is True

    # the admin comments and tags d: d is mentioned (with an e-mail), c (a follower) gets a quiet notification, the author gets none
    r = client.post(f"{base}/comments", json={"entity_type": "work_item", "entity_id": t["id"], "body": "Please review @d.co1 before Friday", "mentions": [d]}, headers=admin)
    assert r.status_code == 201, r.text
    nd = _notes(client, me_d)
    assert nd and nd[0]["kind"] == "mention" and "mentioned you" in nd[0]["title"] and "Write the spec" in nd[0]["title"]
    assert any(n["kind"] == "comment" for n in _notes(client, me_c))
    assert not any(n["kind"] in ("mention", "comment") for n in _notes(client, admin))
    mails = client.get(f"{API}/notifications/outbox?size=30", headers=admin).json()["items"]
    assert any(m["to"] == "d.co1@x.example" and "mentioned" in m["subject"] for m in mails)

    # someone with no access to this project cannot be tagged into it
    other, _, _ = _project(client, admin, "co2", with_locations=False)
    outsider = _login(client, "a.co2@x.example")
    before = len(_notes(client, outsider))
    from tests.test_task_grid import _user
    stranger = _user(client, admin, "stranger.co@x.example")
    client.post(f"{base}/comments", json={"entity_type": "work_item", "entity_id": t["id"], "body": "hi @stranger", "mentions": [stranger]}, headers=admin)
    assert len(_notes(client, _login(client, "stranger.co@x.example"))) == 0 and len(_notes(client, outsider)) == before

    # unfollow
    assert client.put(f"{base}/follow/{t['id']}", json={"follow": False}, headers=me_c).json()["following"] is False

    # the activity feed: a change reads as old to new, and comments and creation appear
    client.patch(f"{base}/work-items/{t['id']}", json={"title": "Write the full spec", "status": "in_progress"}, headers=admin)
    feed = client.get(f"{base}/activity?entity_type=work_item&entity_id={t['id']}", headers=admin)
    assert feed.status_code == 200, feed.text
    items = feed.json()["items"]
    ch = next(i for i in items if i["action"] == "update")
    labels = {x["label"]: (x["from"], x["to"]) for x in ch["changes"]}
    assert labels["name"] == ("Write the spec", "Write the full spec") and labels["status"][1] == "In Progress"
    assert any(i["action"] == "comment" and "review" in i["text"] for i in items) and any(i["action"] == "create" for i in items)
    assert items[0]["at"] >= items[-1]["at"]
