const express = require("express");
const verifyToken = require("../middlewares/verifyToken");
const requireRole = require("../middlewares/requireRole");
const {
  addBookRequest,
  getMyBookRequests,
  getAllBookRequests,
  updateBookRequestStatus,
  deleteBookRequest,
} = require("../controllers/bookRequests.controller");

const router = express.Router();

// Members request books and manage their own requests; librarians and
// admins manage every request from the dashboard.
router.post("/book-requests", verifyToken, addBookRequest);
router.get("/book-requests", verifyToken, getMyBookRequests);
router.get(
  "/admin/book-requests",
  verifyToken,
  requireRole("librarian", "admin"),
  getAllBookRequests
);
router.patch(
  "/admin/book-requests/:id",
  verifyToken,
  requireRole("librarian", "admin"),
  updateBookRequestStatus
);
router.delete("/book-requests/:id", verifyToken, deleteBookRequest);

module.exports = router;
