from urllib.parse import unquote

from main import session

from Python.x.modules.Page import Page
from Python.x.modules.Response import Response
from Python.x.modules.Globals import Globals
from Python.x.modules.User import User
from Python.x.modules.PostgreSQL import PostgreSQL

# @Page.build({
# 	"enabled": False,
# 	"methods": ["GET", "POST"],
# 	"authenticity_statuses": ["unauthorized"],
# 	"endpoints": ["/eMail_confirmation"]
# })
@Page.build()
def eMail_confirmation(request):
	if request.method == "POST":
		# I/ data validations

		# Check if "for" neant to go to here
		if request.form["for"] != "eMail_confirmation": return Response.make(type="warning", message="invalid_request")
		if "verification_code" not in request.form or not request.form["verification_code"]: return Response.make(type="warning", message="eMail_confirmation_code_empty", field="verification_code")

		int_verification_code = int(request.form["verification_code"])


		user = PostgreSQL.execute(
			SQL="""SELECT "eMail_verification_code" FROM "users" WHERE "id" = %s LIMIT 1;""",
			params=[session["user"]["id"]],
			fetch_type="one"
		)

		if "error" in user or user["data"] is None: return Response.make(type="error", message="database_error")


		# Check if verification code does not match then increment the counter
		if int_verification_code != user["data"]["eMail_verification_code"]:
			data = PostgreSQL.execute(
				SQL="""UPDATE "users" SET "eMail_verification_attempts_count" = "eMail_verification_attempts_count" + 1 WHERE "id" = %s;""",
				params=[session["user"]["id"]]
			)

			if "error" in data: return Response.make(type="error", message="database_error")



			return Response.make(type="warning", message="eMail_confirmation_code_did_not_match", field="verification_code")

		# Success | Match
		if int_verification_code == user["data"]["eMail_verification_code"]:
			data = PostgreSQL.execute(
				SQL="""
					UPDATE "users" SET
						"eMail_verified" = b'1',
						"eMail_verification_attempts_count" = "eMail_verification_attempts_count" + 1,
						"authenticity_status" = %s
					WHERE "id" = %s;
				""",
				params=[Globals.USER_AUTHENTICITY_STATUSES["authorized"]["id"], session["user"]["id"]]
			)

			if "error" in data: return Response.make(type="error", message="database_error")


			User.update_session()


			redirect = unquote(request.args.get("redirect")) if "redirect" in request.args else "/"



			return Response.make(
				type="success",
				message="eMail_verification_success",
				set_session_user=True,
				DOM_change=["menu"],
				redirect=redirect
			)

		return Response.make(type="error", message="unknown_error")
