const { ObjectId } = require("mongodb");
const db = require("../config/db");
const getTokenEmail = require("../utils/tokenEmail");
const {
  notifyLibrariansOfBookRequest,
  notifyRequesterOfDecision,
} = require("../utils/bookRequestNotifications");

// Book requests: members ask for a book the library does not own yet
// (title, author, optional notes). Librarians manage them in the
// dashboard — pending, fulfilled or rejected. The requester's email
// always comes from the verified JWT (req.decode), never from the
// request body or query string.
const MAX_TITLE_LENGTH = 200;
const MAX_AUTHOR_LENGTH = 200;
const MAX_NOTES_LENGTH = 1000;
const MAX_REQUESTER_NAME_LENGTH = 100;
const REQUEST_STATUSES = ["pending", "fulfilled", "rejected"];

// The requester's email always comes from the verified JWT (req.decode),
// never from the request body or query string. Returns null and sends a
// 401 when the token carries no email.
const getOwnerEmail = (req, res) => {
  const email = getTokenEmail(req.decode);
  if (!email) {
    res.status(401).send({ status: "unAuthorized Access", code: "401" });
    return null;
  }
  return email;
};

// Parse an id from a route param. Returns the ObjectId, or null after
// sending a 400 for a malformed id.
const parseId = (value, res, what) => {
  try {
    return new ObjectId(value);
  } catch {
    res.status(400).send({ error: `A valid ${what} id is required.` });
    return null;
  }
};

// Validate a request body: title and author are required (after
// trimming), notes are optional. Returns an error message string, or
// null when valid.
const validateRequestInput = (body) => {
  const { title, author, notes } = body || {};
  if (typeof title !== "string" || title.trim() === "") {
    return "The book title is required.";
  }
  if (title.trim().length > MAX_TITLE_LENGTH) {
    return `The book title must be at most ${MAX_TITLE_LENGTH} characters.`;
  }
  if (typeof author !== "string" || author.trim() === "") {
    return "The author is required.";
  }
  if (author.trim().length > MAX_AUTHOR_LENGTH) {
    return `The author must be at most ${MAX_AUTHOR_LENGTH} characters.`;
  }
  if (notes !== undefined && notes !== null && typeof notes !== "string") {
    return "The notes must be a string.";
  }
  if (typeof notes === "string" && notes.length > MAX_NOTES_LENGTH) {
    return `The notes must be at most ${MAX_NOTES_LENGTH} characters.`;
  }
  return null;
};

// POST /book-requests — a signed-in member requests a book. A second
// identical pending request (same title + author, case-insensitive)
// returns 409 — the first one is still waiting. The requester name is
// a display label from the client (their Firebase display name); the
// email always comes from the JWT.
const addBookRequest = async (req, res) => {
  try {
    const email = getOwnerEmail(req, res);
    if (!email) return;
    const inputError = validateRequestInput(req.body);
    if (inputError) {
      res.status(400).send({ error: inputError });
      return;
    }
    const title = req.body.title.trim();
    const author = req.body.author.trim();
    const pending = await db.bookRequestsCollection
      .find({ email, status: "pending" })
      .toArray();
    const duplicate = pending.some(
      (request) =>
        request.title?.toLowerCase() === title.toLowerCase() &&
        request.author?.toLowerCase() === author.toLowerCase()
    );
    if (duplicate) {
      res.status(409).send({
        error:
          "You already have a pending request for this book. Wait for the librarian's decision or cancel it first.",
      });
      return;
    }
    const rawName = req.body?.requesterName;
    const requesterName =
      typeof rawName === "string" && rawName.trim() !== ""
        ? rawName.trim().slice(0, MAX_REQUESTER_NAME_LENGTH)
        : email;
    const request = {
      email,
      requesterName,
      title,
      author,
      notes: (req.body.notes || "").trim(),
      status: "pending",
      createdAt: new Date().toISOString(),
      updatedAt: null,
    };
    const result = await db.bookRequestsCollection.insertOne(request);
    // Tell the librarians and admins a new request is waiting — the
    // notification never blocks the request itself.
    await notifyLibrariansOfBookRequest({
      ...request,
      _id: result.insertedId,
    });
    res.status(201).send({ ...request, _id: result.insertedId });
  } catch (error) {
    res.status(500).send({ error: "Could not save the book request" });
  }
};

// GET /book-requests — the caller's own requests, newest first.
const getMyBookRequests = async (req, res) => {
  try {
    const email = getOwnerEmail(req, res);
    if (!email) return;
    const requests = await db.bookRequestsCollection
      .find({ email })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(requests);
  } catch (error) {
    res.status(500).send({ error: "Could not load your book requests" });
  }
};

// GET /admin/book-requests — librarian/admin only; every request,
// newest first. An optional ?status=pending|fulfilled|rejected filter
// narrows the list; any other value is a 400.
const getAllBookRequests = async (req, res) => {
  try {
    const { status } = req.query || {};
    const query = {};
    if (status !== undefined) {
      if (!REQUEST_STATUSES.includes(status)) {
        res.status(400).send({
          error: "Status must be pending, fulfilled or rejected.",
        });
        return;
      }
      query.status = status;
    }
    const requests = await db.bookRequestsCollection
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();
    res.send(requests);
  } catch (error) {
    res.status(500).send({ error: "Could not load the book requests" });
  }
};

// PATCH /admin/book-requests/:id — librarian/admin only; sets the
// status to pending, fulfilled or rejected (reopening a decided request
// sets it back to pending).
const updateBookRequestStatus = async (req, res) => {
  try {
    const requestId = parseId(req.params.id, res, "book request");
    if (!requestId) return;
    const { status } = req.body || {};
    if (!REQUEST_STATUSES.includes(status)) {
      res.status(400).send({
        error: "Status must be pending, fulfilled or rejected.",
      });
      return;
    }
    const request = await db.bookRequestsCollection.findOne({
      _id: requestId,
    });
    if (!request) {
      res.status(404).send({ status: "Not Found", code: "404" });
      return;
    }
    const updatedAt = new Date().toISOString();
    await db.bookRequestsCollection.updateOne(
      { _id: requestId },
      { $set: { status, updatedAt } }
    );
    // A decision (fulfilled/rejected) notifies the requesting member,
    // but only on an actual transition into that status — re-saving
    // the same status, or reopening to pending, stays silent.
    if (
      (status === "fulfilled" || status === "rejected") &&
      request.status !== status
    ) {
      await notifyRequesterOfDecision(
        request,
        status,
        getTokenEmail(req.decode)
      );
    }
    res.send({ ...request, status, updatedAt });
  } catch (error) {
    res.status(500).send({ error: "Could not update the book request" });
  }
};

// DELETE /book-requests/:id — the owner (to cancel their request), or
// an admin, removes a request.
const deleteBookRequest = async (req, res) => {
  try {
    const email = getOwnerEmail(req, res);
    if (!email) return;
    const requestId = parseId(req.params.id, res, "book request");
    if (!requestId) return;
    const request = await db.bookRequestsCollection.findOne({
      _id: requestId,
    });
    if (!request) {
      res.status(404).send({ status: "Not Found", code: "404" });
      return;
    }
    const isOwner = request.email === email;
    let isAdmin = false;
    if (!isOwner) {
      const profile = await db.usersCollection.findOne({ email });
      isAdmin = profile?.role === "admin";
    }
    if (!isOwner && !isAdmin) {
      res.status(403).send({ status: "Forbidden", code: "403" });
      return;
    }
    const result = await db.bookRequestsCollection.deleteOne({
      _id: requestId,
    });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: "Could not delete the book request" });
  }
};

module.exports = {
  MAX_TITLE_LENGTH,
  MAX_AUTHOR_LENGTH,
  MAX_NOTES_LENGTH,
  addBookRequest,
  getMyBookRequests,
  getAllBookRequests,
  updateBookRequestStatus,
  deleteBookRequest,
};
