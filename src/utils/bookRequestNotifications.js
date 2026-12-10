const db = require("../config/db");

// Book request notifications: when a member requests a book the library
// does not own, every librarian and admin gets one in-app notification
// (except the requester, in case a librarian requests a book
// themselves). One unread notification per request per staff member —
// each request is new, so there is nothing to dedupe against except a
// retry of the same request. This never throws: a notification failure
// must not break the request that triggered it.
const notifyLibrariansOfBookRequest = async (request) => {
  try {
    const staff = await db.usersCollection
      .find({ role: { $in: ["librarian", "admin"] } })
      .project({ email: 1 })
      .toArray();
    for (const { email } of staff) {
      if (email === request.email) continue;
      const existing = await db.notificationsCollection.findOne({
        email,
        type: "book-request",
        bookRequestId: request._id,
        read: false,
      });
      if (existing) continue;
      await db.notificationsCollection.insertOne({
        email,
        type: "book-request",
        bookRequestId: request._id,
        message: `New book request: "${request.title}" by ${request.author} — requested by ${request.requesterName}.`,
        read: false,
        createdAt: new Date().toISOString(),
      });
    }
  } catch (error) {
    console.error(
      "Could not create book request notifications:",
      error.message
    );
  }
};

module.exports = { notifyLibrariansOfBookRequest };

// The reverse direction: when a librarian or admin decides a request
// (fulfilled or rejected), the requesting member gets one in-app
// notification so they do not have to keep checking the Request page.
// Reopening a request (back to pending) is not a decision and stays
// silent — the caller only invokes this on a transition into
// fulfilled/rejected. Skipped when the decision-maker is the
// requester themselves. Deduped against an unread notification for
// the same request and decision, and never throws.
const notifyRequesterOfDecision = async (request, decision, actorEmail) => {
  try {
    if (!request?.email || request.email === actorEmail) return;
    if (decision !== "fulfilled" && decision !== "rejected") return;
    const existing = await db.notificationsCollection.findOne({
      email: request.email,
      type: "book-request-decision",
      bookRequestId: request._id,
      decision,
      read: false,
    });
    if (existing) return;
    const message =
      decision === "fulfilled"
        ? `Your book request for "${request.title}" by ${request.author} was fulfilled.`
        : `Your book request for "${request.title}" by ${request.author} was not accepted.`;
    await db.notificationsCollection.insertOne({
      email: request.email,
      type: "book-request-decision",
      bookRequestId: request._id,
      decision,
      message,
      read: false,
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "Could not create book request decision notification:",
      error.message
    );
  }
};

module.exports = { notifyLibrariansOfBookRequest, notifyRequesterOfDecision };
