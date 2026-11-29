from tests.test_access import API
from tests.test_three_people import PW, _login, _make, mk_customer, notes, task, world


def test_whatsapp_numbers_validate_and_messages_wait_in_the_outbox(client, admin):
    w = world(client, admin)
    # numbers are cleaned to international form; junk is refused
    r = client.patch(f"{API}/users/{w['vid']}", json={"whatsapp_number": "+91 98765-43210"}, headers=w["g"])
    assert r.status_code == 200 and r.json()["whatsapp_number"] == "+919876543210", r.text
    assert client.patch(f"{API}/users/{w['nid']}", json={"whatsapp_number": "98765"}, headers=w["g"]).status_code == 422
    cust = mk_customer(client, w["g"], "WA1")
    r = client.patch(f"{API}/customers/{cust['id']}", json={"whatsapp_number": "+44 7700 900123", "version": cust.get("version", 1)}, headers=w["g"])
    assert r.status_code == 200 and r.json()["whatsapp_number"] == "+447700900123", r.text
    # an assignment goes to Vaibhav's phone too (waiting in the outbox: no provider is connected), and only to him
    task(client, w, w["g"], "Phone me", responsible_user_ids=[w["vid"]])
    box = client.get(f"{API}/notifications/whatsapp-outbox", headers=w["g"]).json()
    assert box["provider"] is None
    assert [m["to"] for m in box["items"]] == ["+919876543210"] and box["items"][0]["status"] == "not_configured" and "Phone me" in box["items"][0]["body"]
    assert client.get(f"{API}/notifications/whatsapp-outbox", headers=w["v"]).status_code == 403


def test_a_partner_sees_only_what_is_granted_and_can_be_given_work(client, admin):
    w = world(client, admin)
    pid = w["pid"]
    pu = _make(client, admin, "partner@x.example", "Partner Pat", "partner", "developer")
    ph = _login(client, "partner@x.example")
    assert client.get(f"{API}/projects/{pid}", headers=ph).status_code == 404  # not granted: not even visible
    assert client.get(f"{API}/my/tasks", headers=ph).json()["items"] == []
    r = client.put(f"{API}/users/{pu}/project-access", json={"project_ids": [pid]}, headers=w["g"])
    assert r.status_code == 200, r.text
    assert client.get(f"{API}/projects/{pid}", headers=ph).status_code == 200  # granted: visible
    assert client.get(f"{API}/projects/{pid}/summary", headers=ph).status_code == 200
    other = mk_customer(client, w["g"], "PAR")
    op = client.post(f"{API}/projects", json={"customer_id": other["id"], "name": "Not for partner"}, headers=w["g"]).json()
    assert client.get(f"{API}/projects/{op['id']}", headers=ph).status_code == 404  # and nothing else
    base = f"{API}/projects/{pid}/work-items"
    assert client.post(base, json={"title": "Partner adds"}, headers=ph).status_code == 403  # read-only role
    # work cannot be handed to someone who is not on the project team, partner or not
    assert client.post(base, json={"title": "Give", "responsible_user_ids": [pu]}, headers=w["g"]).status_code == 422
