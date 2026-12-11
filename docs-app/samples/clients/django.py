# settings.py
BISCUIT = {
    "base_url": "https://app.example.com/biscuit",  # with the base path
    "secret": os.environ["BISCUIT_CLIENT_SECRET"],
    "tenant_of": "myapp.biscuit.tenant_of",
}

# myapp/views.py
from biscuit_django import NeedsReauthError, get_client


def create_issue(request):
    client = get_client(request)
    try:
        result = client.actions.run(
            "github.issues.create", {"repo": "acme/app", "title": request.POST["title"]}
        )
    except NeedsReauthError:
        return redirect("settings-connections")
    if result.pending:
        return JsonResponse({"approval": result.approval["id"]}, status=202)
    return JsonResponse(result.output)
