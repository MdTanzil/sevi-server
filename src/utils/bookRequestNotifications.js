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
